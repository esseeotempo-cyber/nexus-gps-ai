import type { Metadata } from "next";
import ShareView from "@/components/ShareView";

export const metadata: Metadata = { title: "Acompanhar viagem", robots: { index: false } };

export default async function SharePage({ params }: { params: Promise<{ token: string }> }) {
  return <ShareView token={(await params).token} />;
}
