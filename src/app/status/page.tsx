import type { Metadata } from "next";
import { IntentLink } from "@/components/IntentLink";
import { Nav, Footer } from "@/components/Chrome";
import { StatusView } from "@/components/status/StatusView";
import { loadStatus } from "@/lib/status/source";
import { foldAliases, readTraffic } from "@/lib/status/traffic";
import { getEndpointDoc } from "@/lib/manifest/endpoints";
import "@/components/reference/reference.css";

export const metadata: Metadata = {
  title: "Endpoint Status: Ethiopian Bank Receipt Checks",
  description: "Can you check a receipt for your bank right now? An hourly health check of every bank receipt endpoint cheki uses, with retries, error codes and 7-day uptime: working, degraded, down, or only reachable from Ethiopian networks. Endpoint health only; it never verifies a receipt.",
  alternates: { canonical: "/status" },
};

// The hourly status model lives on the status-data branch (src/lib/status/source.ts),
// not in the build: /api/status/refresh rebuilds this page when it changes. The
// half-hour timer is for the per-hour counts of real checks (readTraffic).
export const revalidate = 1800;

export default async function StatusPage() {
  const [{ status }, raw] = await Promise.all([loadStatus(), readTraffic()]);
  // One row per bank: alias counts (cbe-new) join their bank's.
  const traffic = raw && foldAliases(raw, (id) => getEndpointDoc(id)?.aliasOf);
  return (
    <>
      <Nav />
      <main className="container ref st">
        <nav aria-label="Breadcrumb" className="ref-crumbs">
          <IntentLink href="/">Home</IntentLink>
          <span aria-hidden="true">/</span>
          <span aria-current="page">Status</span>
        </nav>
        <h1 className="ref-h1">Bank status</h1>
        <StatusView status={status} traffic={traffic} />
      </main>
      <Footer />
    </>
  );
}
