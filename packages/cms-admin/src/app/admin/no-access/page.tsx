import { NoAccessGate } from "@/components/gate-screen";

/** Where the proxy sends a signed-in user who is on no site (Security W53 K2). Shows nothing of any site. */
export default function NoAccessPage() {
  return <NoAccessGate />;
}
