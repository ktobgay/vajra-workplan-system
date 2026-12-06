'use client';

import { MaterialRequestsPanel } from '@/components/store/MaterialRequestsPanel';

/** Any head can ask the store for a material that isn't in stock, and follow its status here. */
export default function MaterialRequestsPage() {
  return (
    <div>
      <h1>Material Requests</h1>
      <p className="meta" style={{ marginTop: -6 }}>
        Ask the Store &amp; Procurement section for a material that isn’t in stock. Add details and a picture if it helps them buy the right thing.
      </p>
      <MaterialRequestsPanel />
    </div>
  );
}
