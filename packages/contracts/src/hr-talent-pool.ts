export type TalentCandidateStatus = "reserve" | "contacted" | "archived";

export interface TalentCandidateSummary {
  readonly id: string;
  readonly fullName: string;
  readonly direction: string;
  readonly status: TalentCandidateStatus;
  readonly receivedOn: string;
  readonly updatedAt: string;
}

export interface TalentCandidateFields {
  readonly fullName: string;
  readonly direction: string;
  readonly contact: string;
  readonly notes: string;
  readonly status: TalentCandidateStatus;
  readonly receivedOn: string;
}

export interface TalentCandidateDetail extends TalentCandidateSummary, TalentCandidateFields {
  readonly resumeName: string;
  readonly revision: number;
}

export interface TalentCandidateSearch {
  readonly query: string;
  readonly direction: string;
  readonly status: TalentCandidateStatus | null;
  readonly offset: number;
}

export interface TalentCandidatePage {
  readonly items: readonly TalentCandidateSummary[];
  readonly directions: readonly string[];
  readonly total: number;
  readonly offset: number;
  readonly limit: number;
  readonly canEdit: boolean;
}
