import Workspace from "@/Workspace/Workspace";

/** In the App Router, dynamic route params arrive as a Promise. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <Workspace id={id} />;
}
