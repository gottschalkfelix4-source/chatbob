import type { ReactNode } from "react";
import { PanelLeft, ChevronLeft } from "lucide-react";
import { useHub } from "./state";
import { Icon, Tabs } from "./ui";
import { t } from "./api";
import "./pages.css";
export function Page({
  title,
  tabs,
  value,
  change,
  children,
  tools,
}: {
  title: string;
  tabs?: Record<string, string>;
  value?: string;
  change?: (s: string) => void;
  children: ReactNode;
  tools?: ReactNode;
}) {
  const h = useHub();
  return (
    <section className="page">
      <header className="pagebar">
        {h.mobile && (
          <Icon
            label={t("Navigation öffnen", "Open navigation")}
            onClick={h.showNav}
          >
            <PanelLeft />
          </Icon>
        )}
        <h1 className="ellipsis">{title}</h1>
        <span className="grow" />
        {tools}
        <button className="quiet back" onClick={() => h.go("chat")}>
          <ChevronLeft /> Chat
        </button>
      </header>
      <div className="pageBody scroll">
        <div className="pageWidth stack wide">
          {tabs && change && (
            <Tabs tabs={tabs} value={value || ""} change={change} />
          )}
          {children}
        </div>
      </div>
    </section>
  );
}
