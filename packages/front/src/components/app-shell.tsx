"use client";

import { BarChart3, Briefcase, Building2, CircleHelp, Mail, UserRound } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { isGmailEnabled } from "@/features/gmail/gmail-enabled";
import { ProfileProvider, useProfile } from "@/features/profiles/profile-provider";
import { ProfileSwitcher } from "@/features/profiles/profile-switcher";

const SECTIONS = [
  { href: "/profile", label: "Mi perfil", icon: UserRound },
  { href: "/vacancies", label: "Vacantes", icon: Briefcase },
  { href: "/companies", label: "Empresas", icon: Building2 },
  { href: "/quiz", label: "Cuestionarios", icon: CircleHelp },
  { href: "/metrics", label: "Métricas", icon: BarChart3 },
  { href: "/gmail", label: "Gmail", icon: Mail },
] as const;

function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Navegación entre secciones; cada sección es una ruta. En móvil cierra el panel al elegir. */
function SectionNav({ pathname }: { pathname: string }) {
  const { setOpenMobile } = useSidebar();
  return (
    <SidebarContent data-id="app-shell__nav">
      <SidebarGroup>
        <SidebarGroupContent>
          <nav aria-label="Secciones">
            <SidebarMenu>
              {SECTIONS.filter(({ href }) => href !== "/gmail" || isGmailEnabled()).map(
                ({ href, label, icon: Icon }) => {
                  const active = isActive(pathname, href);
                  return (
                    <SidebarMenuItem key={href}>
                      <SidebarMenuButton
                        render={
                          <Link
                            href={href}
                            aria-current={active ? "page" : undefined}
                            onClick={() => setOpenMobile(false)}
                          />
                        }
                        isActive={active}
                        tooltip={label}
                      >
                        <Icon />
                        <span>{label}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                },
              )}
            </SidebarMenu>
          </nav>
        </SidebarGroupContent>
      </SidebarGroup>
    </SidebarContent>
  );
}

function AppShellContent({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { activeProfileId } = useProfile();
  const section = SECTIONS.find(({ href }) => isActive(pathname, href));
  const title = pathname === "/profiles" ? "Perfiles" : (section?.label ?? "Apply");

  return (
    <TooltipProvider>
      <SidebarProvider data-id="app-shell">
        <Sidebar collapsible="icon">
          <SidebarHeader data-id="app-shell__header">
            <h1 className="truncate px-2 py-1.5 font-semibold tracking-tight group-data-[collapsible=icon]:sr-only">
              Apply
            </h1>
          </SidebarHeader>
          <SectionNav pathname={pathname} />
          <SidebarFooter data-id="app-shell__footer">
            <p className="px-2 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">
              Todo se guarda en local en <code>./data</code>
            </p>
          </SidebarFooter>
          <SidebarRail />
        </Sidebar>
        <SidebarInset className="min-w-0">
          <header
            className="sticky top-0 z-10 flex h-12 shrink-0 items-center gap-2 border-b bg-background/90 px-3 backdrop-blur"
            data-id="app-shell__topbar"
          >
            <SidebarTrigger />
            <span className="truncate text-sm font-medium">{title}</span>
            <ProfileSwitcher />
          </header>
          <main
            key={activeProfileId}
            className="mx-auto w-full max-w-[1600px] min-w-0 p-4"
            data-id="app-shell__main"
          >
            {children}
          </main>
        </SidebarInset>
        <Toaster richColors position="bottom-right" />
      </SidebarProvider>
    </TooltipProvider>
  );
}

/** Layout de la app: barra lateral con las secciones y el contenido de la ruta al lado. */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <ProfileProvider>
      <AppShellContent>{children}</AppShellContent>
    </ProfileProvider>
  );
}
