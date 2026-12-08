import { RoleArea } from "@/components/layout/role-area";

export default function Layout({ children }: LayoutProps<"/dueno">) {
  return <RoleArea roles={["owner"]}>{children}</RoleArea>;
}
