"""Read the grant report through the 1C web client, touching only report controls."""

from collections.abc import Callable
from datetime import date
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from .onec_statement import ACCOUNT, OnecContract, OnecError, parse_statement
from .settings import Settings

REPORT = "Оборотно-сальдовая ведомость по счету"
START, END = '[id$="_НачалоПериода_i0"]', '[id$="_КонецПериода_i0"]'
ACCOUNT_FIELD, GENERATE = '[id$="_Счет_i0"]', '[id$="_Сформировать"]'
SAVE = '[id$="_cmd_SaveButton"]'


def connection(settings: Settings) -> tuple[str, date]:
    value = settings.onec_web_url.strip()
    try:
        parsed = urlsplit(value)
        valid = (
            parsed.scheme == "https" and bool(parsed.hostname)
            and not (parsed.username or parsed.password or parsed.query or parsed.fragment)
        )
    except ValueError:
        valid = False
    if (
        not valid or not settings.onec_username or settings.onec_start_date is None
        or not settings.onec_accounts
        or not all(ACCOUNT.fullmatch(account) for account in settings.onec_accounts)
    ):
        raise OnecError("configuration")
    return value, settings.onec_start_date


async def read_contracts(
    settings: Settings, today: date, browser_path: str | None = None,
    proxy: str | None = None,
) -> list[OnecContract]:
    """Return every contract of every configured account, or fail as a whole."""
    # Playwright is installed only in the reader image, not in the API.
    from playwright.async_api import (  # type: ignore[import-not-found]
        Error,
        async_playwright,
    )

    address, start = connection(settings)
    result: list[OnecContract] = []
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(
            executable_path=browser_path, proxy={"server": proxy} if proxy else None,
        )
        try:
            page = await browser.new_page(
                locale="ru-RU", timezone_id="Asia/Tashkent",
                viewport={"width": 1500, "height": 950}, accept_downloads=True,
            )
            page.set_default_timeout(30_000)
            step = "sign_in"
            try:
                await page.goto(address)
                await page.fill("#authWindow_basic_login", settings.onec_username)
                await page.fill(
                    "#authWindow_basic_password", settings.onec_password.get_secret_value(),
                )
                await page.click("#authWindow_basic_okButton")
                section = page.locator("#themesCell div").get_by_text("Отчеты", exact=True)
                await section.first.click(timeout=90_000)
                step = "open_report"
                await _visible(page, REPORT).click()
                await page.locator(START).last.wait_for()
                for account in settings.onec_accounts:
                    step = f"report_{account}"
                    content = await _export(page, account, start, today)
                    result += parse_statement(content, account)
            except Error as error:
                # The browser message may quote the page, so only the step is kept.
                raise OnecError(f"web_{step}"[:48]) from error
            finally:
                # Leaving the page lets 1C end the session and free its licence.
                try:
                    await page.goto("about:blank")
                    await page.wait_for_timeout(1500)
                except Error:
                    pass
        finally:
            await browser.close()
    return result


def _visible(page: Any, text: str) -> Any:
    return page.get_by_text(text, exact=True).filter(visible=True).last


async def _type(page: Any, selector: str, value: str) -> None:
    await page.locator(selector).last.click()
    await page.keyboard.press("Control+A")
    await page.keyboard.type(value, delay=40)


async def _export(page: Any, account: str, start: date, today: date) -> bytes:
    for selector, day in ((START, start), (END, today)):
        await _type(page, selector, day.strftime("%d%m%Y"))
        await page.keyboard.press("Tab")
        await page.wait_for_timeout(700)
        if await page.locator(selector).last.input_value() != day.strftime("%d.%m.%Y"):
            raise OnecError("web_period")
    await _type(page, ACCOUNT_FIELD, account)
    await page.wait_for_timeout(1500)
    await page.keyboard.press("Enter")
    await page.wait_for_timeout(1000)
    if await page.locator(ACCOUNT_FIELD).last.input_value() != account:
        raise OnecError("web_account")
    await page.locator(GENERATE).last.click()
    await _wait_report(page, lambda text: f"по счету {account} за" in text)
    await page.locator(SAVE).last.click()
    return await _download(page)


async def _wait_report(page: Any, ready: Callable[[str], bool]) -> None:
    from playwright.async_api import Error

    for _ in range(120):
        for frame in page.frames[1:]:
            try:
                text = await frame.evaluate("document.body ? document.body.innerText : ''")
            except Error:
                continue  # 1C replaces the report frames while it draws the result.
            if ready(text):
                await page.wait_for_timeout(1500)
                return
        await page.wait_for_timeout(500)
    raise OnecError("web_report_timeout")


async def _download(page: Any) -> bytes:
    # This dialog saves a copy to our side; it does not write to 1C.
    await page.locator('[id$="_FileType_DLB"]').last.click()
    await page.get_by_text("(*.xlsx)").filter(visible=True).last.click()
    await page.wait_for_timeout(700)
    if "*.xlsx" not in await page.locator('[id$="_FileType_i0"]').last.input_value():
        raise OnecError("web_format")
    async with page.expect_download(timeout=60_000) as pending:
        await _visible(page, "OK").click()
    download = await pending.value
    content = Path(await download.path()).read_bytes()
    await download.delete()
    return content
