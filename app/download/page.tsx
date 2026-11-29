import { redirect } from "next/navigation";

export default async function DownloadPage({ searchParams }: PageProps<"/download">) {
  const { job } = await searchParams;
  redirect(typeof job === "string" && /^[0-9a-f-]{36}$/i.test(job) ? `/editor/${job}` : "/account");
}
