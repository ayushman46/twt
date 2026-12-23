import type { ReactNode } from "react";
import clsx from "clsx";
import { ChevronRight, FileCode2, FileJson, Folder, Pin, Puzzle } from "lucide-react";
import { LogoMark } from "@/components/site/logo";

/*
 * Small coded diagrams for the install guide (English and हिन्दी): what each
 * step looks like, with the one control to use ringed in the accent colour.
 * They're decorative (aria-hidden): the step text says everything. Labels of
 * Chrome's own buttons stay in English because that's how Chrome shows them
 * to most people; twtdash's own labels follow the page language.
 */

const ring = "ring-2 ring-accent ring-offset-2 ring-offset-inset";

function Frame({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div aria-hidden="true" className={clsx("max-w-sm overflow-hidden rounded-lg border border-line bg-inset text-[12.5px] leading-normal text-fg-2", className)}>
      {children}
    </div>
  );
}

/** A browser tab strip with one active tab. */
function Tabs({ tabs }: { tabs: Array<{ label: string; icon: ReactNode; active?: boolean }> }) {
  return (
    <div className="flex items-end gap-1 border-b border-line bg-panel-2 px-2 pt-2">
      {tabs.map((tab) => (
        <div
          key={tab.label}
          className={clsx(
            "flex h-7 min-w-0 max-w-[11rem] items-center gap-1.5 rounded-t-md px-2.5",
            tab.active ? "bg-inset text-fg" : "text-muted",
          )}
        >
          {tab.icon}
          <span className="truncate">{tab.label}</span>
        </div>
      ))}
    </div>
  );
}

const XMark = () => (
  <span lang="en" className="flex size-3.5 shrink-0 items-center justify-center rounded-[3px] bg-fg text-[9px] font-bold leading-none text-bg">
    X
  </span>
);

/** Step 2: the unzipped folder, with manifest.json in it. */
export function FolderFigure({ folder }: { folder: string[] }) {
  return (
    <Frame>
      <div className="flex items-center gap-1 border-b border-line bg-panel-2 px-3 py-2 text-muted">
        <Folder className="size-3.5 shrink-0" />
        {folder.map((part, i) => (
          <span key={part} className="flex items-center gap-1">
            {i > 0 ? <ChevronRight className="size-3 shrink-0" /> : null}
            <span lang="en" className={i === folder.length - 1 ? "text-fg" : undefined}>
              {part}
            </span>
          </span>
        ))}
      </div>
      <ul lang="en" className="space-y-1 p-3 font-mono text-[12px]">
        {["assets", "icon"].map((name) => (
          <li key={name} className="flex items-center gap-2 px-1.5 py-0.5">
            <Folder className="size-3.5 shrink-0 text-muted" />
            {name}
          </li>
        ))}
        <li className="flex items-center gap-2 px-1.5 py-0.5">
          <FileCode2 className="size-3.5 shrink-0 text-muted" />
          background.js
        </li>
        <li className={clsx("flex w-fit items-center gap-2 rounded px-1.5 py-0.5 text-fg", ring)}>
          <FileJson className="size-3.5 shrink-0 text-muted" />
          manifest.json
        </li>
      </ul>
    </Frame>
  );
}

/** Step 3: the address bar. */
export function AddressBarFigure({ url }: { url: string }) {
  return (
    <Frame>
      <div className="flex items-center gap-2 p-3">
        <div className={clsx("flex h-8 flex-1 items-center rounded-full border border-line-strong bg-panel px-3.5 font-mono text-[12.5px] text-fg", ring)}>
          <span lang="en">{url}</span>
          <span className="ml-0.5 h-4 w-px bg-fg-2" />
        </div>
      </div>
    </Frame>
  );
}

/** Steps 4 and 5: Chrome's extensions page with Developer mode on and its three buttons. */
export function ExtensionsPageFigure({ focus }: { focus: "developer-mode" | "load-unpacked" }) {
  return (
    <Frame>
      <div lang="en" className="flex items-center justify-between gap-3 border-b border-line bg-panel px-3.5 py-2.5">
        <span className="text-[13px] font-semibold text-fg">Extensions</span>
        <span className={clsx("flex items-center gap-2 rounded-md px-1.5 py-1", focus === "developer-mode" && ring)}>
          <span className="text-fg-2">Developer mode</span>
          <span className="flex h-4 w-7 items-center justify-end rounded-full bg-accent p-0.5">
            <span className="size-3 rounded-full bg-accent-fg" />
          </span>
        </span>
      </div>
      <div lang="en" className="flex flex-wrap gap-2 p-3">
        {["Load unpacked", "Pack extension", "Update"].map((label) => (
          <span
            key={label}
            className={clsx(
              "rounded-md border border-line-strong bg-panel px-2.5 py-1",
              label === "Load unpacked" ? clsx("text-fg", focus === "load-unpacked" && ring) : "text-muted",
            )}
          >
            {label}
          </span>
        ))}
      </div>
    </Frame>
  );
}

/** Step 6: the puzzle-piece menu with the pin next to twtdash. */
export function PinFigure() {
  return (
    <Frame>
      <div className="flex items-center gap-2 border-b border-line bg-panel-2 px-3 py-2">
        <div className="h-6 flex-1 rounded-full border border-line bg-inset" />
        <span className="flex size-6 items-center justify-center rounded-md bg-panel-3 text-fg">
          <Puzzle className="size-3.5" />
        </span>
      </div>
      <div className="flex justify-end p-3">
        <div className="w-56 rounded-lg border border-line-strong bg-panel p-2">
          <div lang="en" className="px-1.5 pb-1.5 text-[11.5px] font-medium text-muted">
            Extensions
          </div>
          <div className="flex items-center gap-2 rounded-md px-1.5 py-1.5">
            <LogoMark className="size-4" />
            <span lang="en" className="flex-1 text-fg">
              twtdash
            </span>
            <span className={clsx("flex size-6 items-center justify-center rounded-md text-fg", ring)}>
              <Pin className="size-3.5" />
            </span>
          </div>
        </div>
      </div>
    </Frame>
  );
}

/** First sync, step 1–2: the welcome tab twtdash opens, with its sync button. */
export function WelcomeFigure({ tab, title, button }: { tab: string; title: string; button: string }) {
  return (
    <Frame>
      <Tabs tabs={[{ label: tab, icon: <LogoMark className="size-3.5 shrink-0" />, active: true }]} />
      <div className="p-4">
        <div className="text-[14px] font-semibold text-fg">{title}</div>
        <div className="mt-1.5 h-2 w-4/5 rounded-full bg-panel-3" />
        <div className="mt-1.5 h-2 w-3/5 rounded-full bg-panel-3" />
        <span className={clsx("mt-4 inline-flex h-8 items-center rounded-md bg-accent px-3 text-[12.5px] font-medium text-accent-fg", ring)}>
          {button}
        </span>
      </div>
    </Frame>
  );
}

/** First sync, step 3: the X tab stays in front while twtdash's panel counts up. */
export function KeepInFrontFigure({ xTab, appTab, syncing, hint }: { xTab: string; appTab: string; syncing: string; hint: string }) {
  return (
    <Frame>
      <Tabs
        tabs={[
          { label: appTab, icon: <LogoMark className="size-3.5 shrink-0" /> },
          { label: xTab, icon: <XMark />, active: true },
        ]}
      />
      <div className="relative h-44 p-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="mb-3 flex gap-2">
            <div className="size-6 shrink-0 rounded-full bg-panel-3" />
            <div className="flex-1 space-y-1.5 pt-1">
              <div className="h-2 w-2/3 rounded-full bg-panel-3" />
              <div className="h-2 w-1/2 rounded-full bg-panel-2" />
            </div>
          </div>
        ))}
        <div className={clsx("absolute bottom-3 right-3 w-52 rounded-lg border border-line-strong bg-panel p-2.5", ring)}>
          <div className="flex items-center gap-2">
            <LogoMark className="size-5 shrink-0" />
            <div className="min-w-0">
              <div className="truncate text-[12px] font-medium text-fg">{syncing}</div>
              <div className="text-[11.5px] tabular-nums text-muted">340</div>
            </div>
          </div>
          <div className="mt-2 h-[3px] overflow-hidden rounded-full bg-panel-3">
            <div className="h-full w-2/5 rounded-full bg-accent" />
          </div>
          <div className="mt-1.5 text-[11.5px] leading-snug text-muted">{hint}</div>
        </div>
      </div>
    </Frame>
  );
}
