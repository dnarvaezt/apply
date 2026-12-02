import type { QuizSessionState, QuizWsInfo } from "@apply/shared";
import { request } from "./http.ts";

export const quizApi = {
  status: () => request<QuizSessionState>("/quiz/status"),
  wsInfo: () => request<QuizWsInfo>("/quiz/ws-info"),
};
