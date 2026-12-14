import { Outline } from "./Outline";
import { isMobile } from "../editor/platform";
import { WindowHeader } from "./WindowHeader";
import { EditorToolbar } from "./EditorToolbar";
import { PreviewToolbar } from "./PreviewToolbar";
import { HistoryToolbar } from "./HistoryToolbar";
import { SettingsToolbar } from "./SettingsToolbar";
import { DisplayArea } from "./DisplayArea";
import { StatusFooter } from "./StatusFooter";
import { HeadingMenu } from "./HeadingMenu";
import { Toast } from "./Toast";
export function AppShell() {
  if (isMobile) return <>
    <WindowHeader />
    <div className="workspace mobile-workspace">
      <Outline />
      <DisplayArea>
        <aside className="tool-rail app-bar" aria-label="页面工具栏">
          <EditorToolbar /><PreviewToolbar /><HistoryToolbar /><SettingsToolbar />
        </aside>
      </DisplayArea>
    </div>
    <StatusFooter /><HeadingMenu /><Toast />
  </>;
  return (
    <>
      <WindowHeader />
      <div className="workspace">
        <Outline />
        <div className="tool-rail-frame">
          <aside className="tool-rail app-bar" aria-label="页面工具栏">
            <EditorToolbar />
            <PreviewToolbar />
            <HistoryToolbar />
            <SettingsToolbar />
          </aside>
        </div>
        <DisplayArea />
      </div>
      <StatusFooter />
      <HeadingMenu />
      <Toast />
    </>
  );
}
