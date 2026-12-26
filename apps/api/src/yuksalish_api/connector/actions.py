"""Finite action registry, never an arbitrary URL, SQL or administrator executor."""

from .actions_absence import TOOLS as ABSENCE_TOOLS
from .actions_approvals import TOOLS as APPROVAL_TOOLS
from .actions_calendar import TOOLS as CALENDAR_TOOLS
from .actions_grants import TOOLS as GRANT_TOOLS
from .actions_letters import TOOLS as LETTER_TOOLS
from .actions_mail import TOOLS as MAIL_TOOLS
from .actions_messaging import TOOLS as MESSAGING_TOOLS
from .actions_projects import TOOLS as PROJECT_TOOLS
from .actions_reports import TOOLS as REPORT_TOOLS
from .actions_tasks import TOOLS as TASK_TOOLS
from .actions_trips import TOOLS as TRIP_TOOLS

ACTION_TOOLS = {
    spec.name: spec for spec in (
        *TASK_TOOLS, *MESSAGING_TOOLS, *APPROVAL_TOOLS, *ABSENCE_TOOLS, *TRIP_TOOLS,
        *LETTER_TOOLS, *MAIL_TOOLS,
        *CALENDAR_TOOLS, *GRANT_TOOLS, *PROJECT_TOOLS, *REPORT_TOOLS,
    )
}
