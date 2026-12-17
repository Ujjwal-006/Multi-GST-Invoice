import type { MouseEvent } from "react";
import type { ThemeMode } from "../components/ui";
import { HeroSection } from "./landing/HeroSection";
import { CapabilitiesSections } from "./landing/CapabilitiesSections";
import { CommunityAndFooter } from "./landing/CommunityAndFooter";

interface LandingProps {
  onOpenLogin: () => void;
  onOpenWorkspace: () => void;
  theme: ThemeMode;
  onToggleTheme: (event: MouseEvent<HTMLButtonElement>) => void;
}

export function Landing({ onOpenLogin, onOpenWorkspace, theme, onToggleTheme }: LandingProps) {
  return (
    <div className="min-h-screen overflow-x-clip bg-[#E8E8F0] text-[#14131A]">
      <main>
        <HeroSection
          onOpenLogin={onOpenLogin}
          onOpenWorkspace={onOpenWorkspace}
          theme={theme}
          onToggleTheme={onToggleTheme}
        />
        <CapabilitiesSections onOpenWorkspace={onOpenWorkspace} />
        <CommunityAndFooter onOpenLogin={onOpenLogin} onOpenWorkspace={onOpenWorkspace} />
      </main>
    </div>
  );
}
