import { Suspense } from "react";
import { createRoot } from "react-dom/client";
import { Viewport3D } from "./Viewport3D";
import { Sidebar, ToolRail } from "./Sidebar";
import { TopBar } from "./TopBar";
import { LayoutPreview } from "./LayoutPreview";
import { LazyEngraveEngine } from "./engraveLazy";
import { StartScreen } from "./StartScreen";
import { useStore } from "./store";
import "./assistant";
import "./styles.css";

function App() {
  const engraveActive = useStore((s) => s.engraveActive);
  const started = useStore((s) => s.started);
  if (!started) return <StartScreen />;
  return (
    <div className="app">
      {engraveActive && (
        <Suspense fallback={null}>
          <LazyEngraveEngine />
        </Suspense>
      )}
      <TopBar />
      <div className="workspace">
        <ToolRail />
        <Sidebar />
        <main className="main">
          <Viewport3D />
          <LayoutPreview />
        </main>
      </div>
    </div>
  );
}

// No StrictMode: its double-mount races with drei <Html> roots in React 19 and drops labels.
createRoot(document.getElementById("root")!).render(<App />);
