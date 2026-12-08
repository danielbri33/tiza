import { RoleArea } from "@/components/layout/role-area";

export default function Layout({ children }: LayoutProps<"/profe">) {
  return <RoleArea roles={["teacher"]}>{children}</RoleArea>;
}
