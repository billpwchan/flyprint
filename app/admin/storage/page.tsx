import StorageView from "../../components/admin/StorageView";
import { now } from "../../lib/server/db";
import { ADMIN_COOKIE, pageCookies } from "../../lib/server/admin/access";
import { adminHere } from "../../lib/server/admin/here";
import { storage } from "../../lib/server/admin/store";

type Props = { searchParams: Promise<{ table?: string }> };

export default async function StoragePage({ searchParams }: Props) {
  const { admin, instead } = await adminHere();
  if (!admin) return instead;
  const { table } = await searchParams;
  return <StorageView storage={storage((await pageCookies())(ADMIN_COOKIE), admin.id)} table={typeof table === "string" ? table : ""} asOf={now()} />;
}
