import { Suspense } from "react";
import { PanelPage } from "../../../components/panel/panel";
import { Denied } from "../../../components/layout/access";
import { isModule } from "../../../lib/permissions";
export default async function Page({ params }: { params: Promise<{ modulo: string }> }) {
  const { modulo } = await params;
  return isModule(modulo) ? <Suspense><PanelPage module={modulo} /></Suspense> : <Denied />;
}
