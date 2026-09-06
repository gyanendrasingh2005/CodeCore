// The backend Express API listens on port 8080 by default (see
// backend/.env.example). Change this if you deploy the backend elsewhere.
export const BACKEND_URL = "http://localhost:8080";

export const SUPPORTED_LANGUAGES = [
  { value: "cpp", label: "C++" },
  { value: "java", label: "Java" },
  { value: "js", label: "JavaScript" },
  { value: "python", label: "Python" },
] as const;

export type Language = (typeof SUPPORTED_LANGUAGES)[number]["value"];

export const DEFAULT_SNIPPETS: Record<Language, string> = {
  cpp: `#include <iostream>\n\nint main() {\n    std::cout << "Hello, world!" << std::endl;\n    return 0;\n}\n`,
  java: `public class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello, world!");\n    }\n}\n`,
  js: `console.log("Hello, world!");\n`,
  python: `print("Hello, world!")\n`,
};

export const FILE_EXTENSIONS: Record<Language, string> = {
  cpp: "cpp",
  java: "java",
  js: "js",
  python: "py",
};

// Polling configuration for checking submission status.
export const POLL_INTERVAL_MS = 1500;
export const POLL_TIMEOUT_MS = 30_000;

// Client-side mirror of the backend's input length cap — purely so the UI
// can warn before submitting; the backend enforces the real limit.
export const MAX_INPUT_LENGTH = 10_000;

export const DEFAULT_FONT_SIZE = 14;
export const MIN_FONT_SIZE = 10;
export const MAX_FONT_SIZE = 24;

// localStorage keys — namespaced so this app doesn't collide with anything
// else that might run on the same origin.
export const STORAGE_KEYS = {
  codeByLanguage: "coderunner:codeByLanguage",
  language: "coderunner:language",
  customInput: "coderunner:customInput",
  theme: "coderunner:theme",
  fontSize: "coderunner:fontSize",
} as const;
