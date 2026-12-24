'use client';

import { MaterialRequestsPanel } from '@/components/store/MaterialRequestsPanel';

/** Any head can ask the store for a material that isn't in stock, and follow its status here. */
export default function MaterialRequestsPage() {
  return (
    <div>
      <MaterialRequestsPanel />
    </div>
  );
}
