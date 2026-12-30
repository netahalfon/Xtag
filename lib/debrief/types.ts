export type DebriefMarks = Record<string, number | null>;
export type DebriefEvent = {
  roster_id: string;
  event_name: string;
  event_date: string;
  location: string | null;
  mine: { all_good: boolean; marks: DebriefMarks; note: string | null; good: string | null; ideas?: string | null; arrived?: number | null; updated_at: string } | null;
  written?: boolean; // another manager of the same event already wrote
  changes: string[];
  hints: string[];
};
export type DebriefInput = { all_good: boolean; marks: DebriefMarks; note: string; good: string; ideas: string; arrived: number | null };
