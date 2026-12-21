export default function Loading() {
  return (
    <main className="main">
      <div className="container">
        <div className="page-head product-head" role="status" aria-label="Loading page">
          <div style={{ width: "100%", minWidth: 0 }}>
            <span className="skeleton" style={{ width: 92, height: 12 }} />
            <div style={{ marginTop: 14 }}>
              <span className="skeleton" style={{ width: 220, height: 34 }} />
            </div>
            <div style={{ marginTop: 12 }}>
              <span className="skeleton" style={{ width: "min(340px, 100%)", height: 14 }} />
            </div>
          </div>
        </div>
        <div className="grid grid-12">
          <div className="card-plain span-12">
            <span className="skeleton row w60" />
            <span className="skeleton row w80" />
            <span className="skeleton row w80" />
          </div>
        </div>
      </div>
    </main>
  );
}
