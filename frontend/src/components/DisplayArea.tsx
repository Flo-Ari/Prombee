import { LanguageSurface } from "./LanguageSurface";
import { RolesSurface } from "./RolesSurface";
import { SpeechSurface } from "./SpeechSurface";
import { OtherSurface } from "./OtherSurface";
import { FloatingSurface } from "./FloatingSurface";
import { UpdatesSurface } from "./UpdatesSurface";
import { ShortcutsSurface } from "./ShortcutsSurface";
import { LibrarySurface } from "./LibrarySurface";
import { EditorSurface } from "./EditorSurface";
import { PreviewSurface } from "./PreviewSurface";
import { HistorySurface } from "./HistorySurface";
import { FeedbackSurface } from "./FeedbackSurface";
export function DisplayArea({ children = null }) {
  return (
    <main>
      {children}
      <OtherSurface />
      <SpeechSurface />
      <FeedbackSurface />
      <LanguageSurface />
      <RolesSurface />
      <FloatingSurface />
      <UpdatesSurface />
      <ShortcutsSurface />
      <LibrarySurface />
      <EditorSurface />
      <PreviewSurface />
      <HistorySurface />
    </main>
  );
}
