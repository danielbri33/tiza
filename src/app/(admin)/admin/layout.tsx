import { RoleArea } from "@/components/layout/role-area";

export default function Layout({ children }: LayoutProps<"/admin">) {
  return <RoleArea roles={["owner", "admin"]}>{children}</RoleArea>;
}
