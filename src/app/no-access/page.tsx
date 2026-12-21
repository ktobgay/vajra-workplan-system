import Link from 'next/link';

export default function NoAccessPage({ searchParams }: { searchParams: { page?: string } }) {
  const page = (searchParams.page || 'this page').slice(0, 80);
  return (
    <div className="card" style={{ maxWidth: 520 }}>
      <h1 style={{ marginTop: 0 }}>No access</h1>
      <p>
        You don&apos;t have access to <strong>{page}</strong>. Ask Admin if you need it.
      </p>
      <Link href="/account" className="btn btn-secondary">
        Go to my account
      </Link>
    </div>
  );
}
