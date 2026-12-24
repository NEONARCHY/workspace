"""Annual report API contracts."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import Field

from .monthly_report_schemas import ReportFile
from .workspace_schemas import ApiModel


class AnnualSubmission(ApiModel):
    id: UUID
    comment: str = Field(default="", max_length=4000)


class AnnualReport(ApiModel):
    id: str
    comment: str
    submitted_at: datetime
    files: list[ReportFile]
    is_late: bool = False


class AnnualMember(ApiModel):
    user_id: str
    name: str
    department: str
    report: AnnualReport | None


class AnnualOverview(ApiModel):
    year: int
    opens_at: datetime
    deadline: datetime
    deadline_passed: bool = False
    status: Literal["upcoming", "open", "closed"]
    can_submit: bool
    can_review: bool
    report: AnnualReport | None
    members: list[AnnualMember]
