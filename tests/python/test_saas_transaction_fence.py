from types import SimpleNamespace

import pytest
from sqlalchemy import create_engine, text

from yuksalish_api import saas_transactions
from yuksalish_api.saas_policy import TenantWriteDisabled, mark_tenant_receipt_transaction
from yuksalish_api.settings import Settings


@pytest.fixture
def fenced_database(monkeypatch):
    state = {"active": True}
    monkeypatch.setattr(saas_transactions, "tenant_can_write", lambda _settings: state["active"])
    engine = create_engine("sqlite://")
    # Real SQLAlchemy connection/transaction/pool events with an in-memory DB;
    # no server or production credentials are involved.
    saas_transactions.install_tenant_transaction_fence(
        SimpleNamespace(sync_engine=engine), Settings(_env_file=None, saas_enabled=True),
    )
    with engine.begin() as connection:
        connection.execute(text("CREATE TABLE journal (id INTEGER PRIMARY KEY, value TEXT)"))
        connection.execute(text("INSERT INTO journal VALUES (1, 'before')"))
    try:
        yield engine, state
    finally:
        engine.dispose()


def test_expiry_prevents_sql_statement_before_it_changes_data(fenced_database):
    engine, state = fenced_database
    state["active"] = False
    with pytest.raises(TenantWriteDisabled), engine.begin() as connection:
        connection.execute(text("UPDATE journal SET value='forbidden' WHERE id=1"))
    with engine.connect() as connection:
        assert connection.scalar(text("SELECT value FROM journal")) == "before"


def test_deadline_is_rechecked_at_commit_after_an_earlier_valid_write(fenced_database):
    engine, state = fenced_database
    with pytest.raises(TenantWriteDisabled), engine.begin() as connection:
        connection.execute(text("UPDATE journal SET value='pending' WHERE id=1"))
        state["active"] = False
    with engine.connect() as connection:
        assert connection.scalar(text("SELECT value FROM journal")) == "before"


@pytest.mark.parametrize("sql", [
    "/* queued operation */ UPDATE journal SET value='forbidden' WHERE id=1",
    "-- delayed job\nWITH candidate AS (SELECT 1) UPDATE journal SET value='forbidden' WHERE id=1",
    "WITH removed AS (DELETE FROM journal RETURNING id) SELECT * FROM removed",
])
def test_commented_or_cte_writes_are_fenced_before_sql_execution(fenced_database, sql):
    engine, state = fenced_database
    state["active"] = False
    with pytest.raises(TenantWriteDisabled), engine.begin() as connection:
        connection.execute(text(sql))
    with engine.connect() as connection:
        assert connection.scalar(text("SELECT value FROM journal")) == "before"


def test_read_only_cte_and_quoted_mutation_words_remain_readable(fenced_database):
    engine, state = fenced_database
    state["active"] = False
    with engine.connect() as connection:
        assert connection.scalar(text(
            "WITH readable AS (SELECT 'UPDATE' AS value) SELECT value FROM readable",
        )) == "UPDATE"


def test_security_write_exception_is_cleared_before_connection_is_reused(fenced_database):
    engine, state = fenced_database
    state["active"] = False
    with engine.begin() as connection:
        connection.info["_saas_security_write"] = True
        connection.execute(text("UPDATE journal SET value='new password hash' WHERE id=1"))
    with engine.connect() as connection:
        assert "_saas_security_write" not in connection.info
        assert connection.scalar(text("SELECT value FROM journal")) == "new password hash"
    with pytest.raises(TenantWriteDisabled), engine.begin() as connection:
        connection.execute(text("UPDATE journal SET value='ordinary mutation' WHERE id=1"))


def test_external_receipt_exception_does_not_authorize_the_next_transaction(fenced_database):
    engine, state = fenced_database
    state["active"] = False
    with engine.connect() as connection:
        mark_tenant_receipt_transaction(connection)
        connection.execute(text("UPDATE journal SET value='provider receipt' WHERE id=1"))
        connection.commit()
        assert "_saas_receipt_transaction" not in connection.info
        with pytest.raises(TenantWriteDisabled):
            connection.execute(text("INSERT INTO journal VALUES (2, 'not a receipt')"))
        connection.rollback()
    with engine.connect() as connection:
        assert connection.scalar(text("SELECT COUNT(*) FROM journal")) == 1
        assert connection.scalar(text("SELECT value FROM journal")) == "provider receipt"
