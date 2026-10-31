import Table from "@/Table/Table";

/** Server component: reads the public config once and hands it to the client-only realtime part. */
export default function Page() {
  const url = process.env.NEXT_PUBLIC_TABLE_WS_URL ?? "ws://127.0.0.1:8000";
  return <Table url={url} />;
}
