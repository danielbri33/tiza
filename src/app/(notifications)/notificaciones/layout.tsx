import { RoleArea } from "@/components/layout/role-area";

/** La campanita es de todos los roles. */
export default function Layout({ children }: LayoutProps<"/notificaciones">) {
  return (
    <RoleArea roles={["owner", "admin", "teacher", "guardian", "student"]}>{children}</RoleArea>
  );
}
