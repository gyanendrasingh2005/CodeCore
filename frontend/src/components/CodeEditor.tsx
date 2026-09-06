import CodeMirror from "@uiw/react-codemirror";
import { cpp } from "@codemirror/lang-cpp";
import { java } from "@codemirror/lang-java";
import { javascript } from "@codemirror/lang-javascript";
import { python } from "@codemirror/lang-python";
import { oneDark } from "@codemirror/theme-one-dark";
import { EditorView } from "@codemirror/view";
import type { Extension } from "@codemirror/state";
import type { Language } from "@/lib/config";

const LANGUAGE_EXTENSIONS: Record<Language, Extension> = {
  cpp: cpp(),
  java: java(),
  js: javascript(),
  python: python(),
};

interface CodeEditorProps {
  value: string;
  language: Language;
  fontSize: number;
  theme: "light" | "dark";
  onChange: (value: string) => void;
  onRunShortcut: () => void;
}

export function CodeEditor({
  value,
  language,
  fontSize,
  theme,
  onChange,
  onRunShortcut,
}: CodeEditorProps) {
  return (
    <CodeMirror
      value={value}
      height="100%"
      theme={theme === "dark" ? oneDark : "light"}
      extensions={[
        LANGUAGE_EXTENSIONS[language],
        EditorView.lineWrapping,
        // Ctrl/Cmd+Enter to run, without swallowing every other shortcut
        // CodeMirror already handles (undo, selection, etc).
        EditorView.domEventHandlers({
          keydown(event) {
            if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
              event.preventDefault();
              onRunShortcut();
              return true;
            }
            return false;
          },
        }),
      ]}
      basicSetup={{
        lineNumbers: true,
        foldGutter: true,
        highlightActiveLine: true,
        highlightActiveLineGutter: true,
        bracketMatching: true,
        closeBrackets: true,
        autocompletion: true,
        indentOnInput: true,
      }}
      style={{ fontSize: `${fontSize}px`, height: "100%" }}
      onChange={onChange}
    />
  );
}
