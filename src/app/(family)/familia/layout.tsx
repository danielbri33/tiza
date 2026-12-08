import { RoleArea } from "@/components/layout/role-area";

export default function Layout({ children }: LayoutProps<"/familia">) {
  return <RoleArea roles={["guardian", "student"]}>{children}</RoleArea>;
}
