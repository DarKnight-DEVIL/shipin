"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Bricolage_Grotesque } from "next/font/google";
import { signOut } from "firebase/auth";

import CommandPalette from "@/components/platform/CommandPalette";
import ShortcutHelp from "@/components/platform/ShortcutHelp";
import { useRouter } from "next/navigation";
import { useUnreadNotifications } from "@/hooks/useUnreadNotifications";
import Sidebar from "./Sidebar";
import { auth } from "@/lib/firebase";
import { endMfaSession } from "@/lib/mfaSessionClient";
import { endPageSession } from "@/lib/pageSessionClient";

const display = Bricolage_Grotesque({
  subsets: ["latin"],
  variable: "--font-display",
  display: "swap",
});

interface PlatformShellProps {
  children: React.ReactNode;
  /** Current user name (provided by parent layout's auth subscription). */
  userName: string;
  /** Current user email (provided by parent layout's auth subscription). */
  userEmail: string;
}

export default function PlatformShell({
  children,
  userName,
  userEmail,
}: PlatformShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const unreadCount = useUnreadNotifications();
  const [mobileOpen, setMobileOpen] = useState(false);
  // The command palette registers its own Cmd/Ctrl+K listener; the sidebar's
  // search button opens it through the shared window event.
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((value) => !value);
        return;
      }

      // "?" is Shift+/ on most layouts. Inside a field it is a character the
      // customer is typing, not a request for help, so typing wins.
      const target = event.target as HTMLElement | null;
      const typing =
        target instanceof HTMLElement &&
        target.closest("input, textarea, select, [contenteditable='true']");

      if (
        event.key === "?" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !typing
      ) {
        event.preventDefault();
        setShortcutsOpen((value) => !value);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    // Close mobile drawer after every navigation - safe to reset state here.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMobileOpen(false);
  }, [pathname]);

  async function handleLogout() {
    try {
      // An admin browsing the customer app still holds an admin elevation; a
      // logout here has to drop it too, or it survives for its full window.
      const idToken = await auth.currentUser?.getIdToken().catch(() => null);

      if (idToken) {
        try {
          await endMfaSession(idToken);
        } catch (error) {
          // Never let the elevation clear block the actual sign-out.
          console.error("Ending MFA session failed:", error);
        }

        try {
          // Same reason: the admin page session must not outlive the sign-out,
          // or the next person on this browser would still be handed admin
          // HTML before the client-side guard could react.
          await endPageSession();
        } catch (error) {
          console.error("Ending page session failed:", error);
        }
      }

      await signOut(auth);
      router.replace("/login");
    } catch (error) {
      console.error("Logout failed:", error);
    }
  }

  return (
    <main
      className={`shipin-app ${display.variable} min-h-screen bg-[var(--background)] text-[var(--foreground)]`}
    >
      {/* Keyboard users land here first and can jump past the sidebar, which is
          otherwise ~20 tab stops on every signed-in page. */}
      <a
        href="#platform-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-[var(--card)] focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-[var(--foreground)] focus:ring-2 focus:ring-[var(--primary)]"
      >
        Skip to content
      </a>
      <Sidebar
        pathname={pathname}
        unreadCount={unreadCount}
        userName={userName}
        userEmail={userEmail}
        mobileOpen={mobileOpen}
        onOpenMobile={() => setMobileOpen(true)}
        onCloseMobile={() => setMobileOpen(false)}
        onLogout={handleLogout}
        onOpenPalette={() => setPaletteOpen(true)}
        onShowShortcuts={() => setShortcutsOpen(true)}
      />
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onLogout={handleLogout}
        onShowShortcuts={() => {
          setPaletteOpen(false);
          setShortcutsOpen(true);
        }}
      />
      <ShortcutHelp
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
      />
      <section
        id="platform-content"
        tabIndex={-1}
        className="min-h-screen md:pl-[248px]"
      >
        <div className="shipin-page">{children}</div>
      </section>
    </main>
  );
}
