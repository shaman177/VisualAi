import React, { useMemo, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as Popover from "@radix-ui/react-popover";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  Box,
  Building2,
  ChevronDown,
  Cpu,
  Home,
  LogOut,
  Search,
  ShieldAlert,
  Users,
  Wrench,
} from "lucide-react";
import { api } from "../api/endpoints";
import { useAuth } from "../auth/AuthContext";
import { useLiveEvents } from "../hooks/useLiveEvents";

interface NavItem {
  to: string;
  label: string;
  icon: React.ReactNode;
  end?: boolean;
}

const OPERATIONS_ITEMS: NavItem[] = [
  { to: "/", label: "Command center", icon: <Home />, end: true },
  { to: "/plants", label: "Plants", icon: <Building2 /> },
  { to: "/assets", label: "Assets", icon: <Cpu /> },
  { to: "/rules", label: "Rules", icon: <ShieldAlert /> },
  { to: "/activity", label: "Activity log", icon: <Activity /> },
];

const ADMIN_ITEMS: NavItem[] = [
  { to: "/asset-types", label: "Asset types", icon: <Box /> },
  { to: "/plan-and-users", label: "Team & plan", icon: <Users /> },
];

const APPROVER_ITEMS: NavItem[] = [
  { to: "/approver", label: "Approver queues", icon: <ShieldAlert />, end: true },
  { to: "/approver/history", label: "History", icon: <Activity /> },
  { to: "/approver/assets", label: "Machines (3D)", icon: <Cpu /> },
];

const TECHNICIAN_ITEMS: NavItem[] = [
  { to: "/technician", label: "Work orders", icon: <Wrench />, end: true },
  { to: "/technician/history", label: "All history", icon: <Activity /> },
  { to: "/technician/assets", label: "Assets & workings", icon: <Cpu /> },
];

const SECTION_LABELS: Record<string, string> = {
  "/": "Command center",
  "/plan-and-users": "Team & plan",
  "/plants": "Plants",
  "/asset-types": "Asset types",
  "/assets": "Assets",
  "/rules": "Rules",
  "/activity": "Activity log",
  "/approver": "Approver workspace",
  "/technician": "Technician workspace",
};

export const AppShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  useLiveEvents();
  const [quickQuery, setQuickQuery] = useState("");
  const [quickOpen, setQuickOpen] = useState(false);

  const trimmed = quickQuery.trim();
  const isAdmin = user?.role === "admin";
  const { data: assetsSearch } = useQuery({
    queryKey: ["quick-find", "assets", trimmed],
    queryFn: () => api.listAssets({ q: trimmed, page_size: 5 }),
    enabled: isAdmin && trimmed.length >= 1,
  });
  const { data: typesSearch } = useQuery({
    queryKey: ["quick-find", "types", trimmed],
    queryFn: () => api.listAssetTypes({ q: trimmed, page_size: 4 }),
    enabled: isAdmin && trimmed.length >= 1,
  });

  const topBreadcrumb = useMemo(() => {
    const seg = "/" + (location.pathname.split("/").filter(Boolean)[0] ?? "");
    return SECTION_LABELS[seg] ?? "Home";
  }, [location.pathname]);

  const roleLabel = user ? user.role.charAt(0).toUpperCase() + user.role.slice(1) : "";

  const handleSignOut = async () => {
    await logout();
    window.location.assign("/login");
  };

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Primary navigation">
        <div className="sidebar__brand" style={{ display: "flex", alignItems: "center", gap: "var(--s-2)" }}>
          <Wrench size={18} style={{ color: "var(--coolant-glow)", flex: "none" }} />
          <span>PlantGuard CMMS</span>
        </div>

        {user?.role === "admin" && (
          <>
            <nav aria-label="Operations" className="sidebar__group">
              <div className="sidebar__group-label">Operations</div>
              {OPERATIONS_ITEMS.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className="nav-item"
                  aria-label={item.label}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </NavLink>
              ))}
            </nav>

            <nav aria-label="Library & admin" className="sidebar__group">
              <div className="sidebar__group-label">Library &amp; admin</div>
              {ADMIN_ITEMS.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className="nav-item"
                  aria-label={item.label}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </NavLink>
              ))}
            </nav>
          </>
        )}

        {user?.role === "approver" && (
          <nav aria-label="Approver workspace" className="sidebar__group">
            <div className="sidebar__group-label">Approver</div>
            {APPROVER_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className="nav-item"
                aria-label={item.label}
              >
                {item.icon}
                <span>{item.label}</span>
              </NavLink>
            ))}
          </nav>
        )}

        {user?.role === "technician" && (
          <nav aria-label="Technician workspace" className="sidebar__group">
            <div className="sidebar__group-label">Technician</div>
            {TECHNICIAN_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className="nav-item"
                aria-label={item.label}
              >
                {item.icon}
                <span>{item.label}</span>
              </NavLink>
            ))}
          </nav>
        )}

        <div className="sidebar__foot">
          <span className="muted" style={{ fontSize: "var(--text-xs)", color: "#8fa1b3" }}>
            Admin console
          </span>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div className="breadcrumb" aria-label="Current section">
            <Link to="/">Admin</Link>
            <span aria-hidden="true">/</span>
            <span style={{ color: "var(--ink)", fontWeight: 500 }}>{topBreadcrumb}</span>
          </div>

          {isAdmin && (
            <Popover.Root open={quickOpen && trimmed.length > 0} onOpenChange={setQuickOpen}>
              <Popover.Anchor asChild>
                <div className="topbar__quick">
                  <Search
                    size={15}
                    style={{
                      position: "absolute",
                      left: 10,
                      top: "50%",
                      transform: "translateY(-50%)",
                      color: "var(--steel-500)",
                      pointerEvents: "none",
                    }}
                  />
                  <input
                    type="search"
                    className="input"
                    style={{ paddingLeft: 32 }}
                    placeholder="Quick find asset or type..."
                    aria-label="Quick find asset or type"
                    value={quickQuery}
                    onFocus={() => setQuickOpen(true)}
                    onChange={(e) => {
                      setQuickQuery(e.target.value);
                      setQuickOpen(true);
                    }}
                  />
                </div>
              </Popover.Anchor>
              <Popover.Portal>
                <Popover.Content
                  className="popover"
                  align="start"
                  sideOffset={6}
                  onOpenAutoFocus={(e) => e.preventDefault()}
                  style={{ width: 340, zIndex: 40 }}
                >
                  {(!assetsSearch?.items.length && !typesSearch?.items.length) ? (
                    <div style={{ padding: "var(--s-3)", color: "var(--steel-500)", fontSize: "var(--text-sm)" }}>
                      No assets or asset types match &ldquo;{trimmed}&rdquo;.
                    </div>
                  ) : (
                    <div style={{ display: "grid", gap: 2 }}>
                      {assetsSearch?.items.map((a) => (
                        <button
                          key={`a-${a.id}`}
                          type="button"
                          className="menu-item"
                          style={{ width: "100%", border: 0, background: "transparent", textAlign: "left" }}
                          onClick={() => {
                            setQuickOpen(false);
                            setQuickQuery("");
                            navigate(`/assets/${a.id}`);
                          }}
                        >
                          <Cpu size={15} />
                          <span style={{ flex: 1 }}>{a.name}</span>
                          <span className="id-chip">{a.tag}</span>
                        </button>
                      ))}
                      {typesSearch?.items.map((t) => (
                        <button
                          key={`t-${t.id}`}
                          type="button"
                          className="menu-item"
                          style={{ width: "100%", border: 0, background: "transparent", textAlign: "left" }}
                          onClick={() => {
                            setQuickOpen(false);
                            setQuickQuery("");
                            navigate(`/asset-types/${t.id}`);
                          }}
                        >
                          <Box size={15} />
                          <span style={{ flex: 1 }}>{t.name}</span>
                          <span className="id-chip">{t.code}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
          )}

          <div className="topbar__spacer" />

          {user && (
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <button type="button" className="topbar__user-btn" aria-label="Account menu">
                  <span>{user.full_name}</span>
                  <span className="badge badge--neutral">{roleLabel}</span>
                  <ChevronDown size={15} />
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content className="popover" align="end" sideOffset={6} style={{ zIndex: 60 }}>
                  <div style={{ padding: "var(--s-2) var(--s-3)", borderBottom: "1px solid var(--line)" }}>
                    <div style={{ fontWeight: 500 }}>{user.full_name}</div>
                    <div className="table__secondary">{user.email}</div>
                  </div>
                  <DropdownMenu.Item className="menu-item" onSelect={handleSignOut}>
                    <LogOut size={15} />
                    <span>Sign out</span>
                  </DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          )}
        </header>

        <main className="content">{children}</main>
      </div>
    </div>
  );
};
