export type QuizSessionStatus = "idle" | "connecting" | "watching" | "analyzing" | "error";

export type QuizReadMode = "dom" | "snapshot";

export type QuizImagesMode = "auto" | "always" | "off";

export type QuizPageMeta = {
  pageId: number;
  title: string;
  url: string;
  source: QuizReadMode;
  hasImage: boolean;
};

export type QuizEntry = {
  id: string;
  timestamp: string;
  pageId: number;
  title: string;
  url: string;
  source: QuizReadMode;
  hasImage: boolean;
  elapsedSeconds: number;
  question: string;
  answer: string;
};

export type QuizSessionState = {
  status: QuizSessionStatus;
  targetUrl: string | null;
  page: QuizPageMeta | null;
  current: QuizEntry | null;
  history: QuizEntry[];
  error: string | null;
  intervalSeconds: number;
};

export type QuizWsInfo = {
  wsPort: number;
  wsPath: string;
};

export type QuizClientMessage =
  | { type: "start"; url: string }
  | { type: "stop" }
  | { type: "retry" };

export type QuizServerMessage =
  | ({ type: "state" } & QuizSessionState)
  | { type: "qa"; entry: QuizEntry };
