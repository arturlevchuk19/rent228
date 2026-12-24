type Shape = 'page' | 'list' | 'form' | 'calendar' | 'summary';

export function LoadingSkeleton({ shape = 'list', label = 'Загрузка данных' }: {
  shape?: Shape;
  label?: string;
}) {
  const columns = shape === 'calendar' ? 'grid-cols-7' : shape === 'summary'
    ? 'grid-cols-3' : shape === 'form' ? 'sm:grid-cols-2' : '';
  const count = { calendar: 35, summary: 3, form: 4, list: 5, page: 6 }[shape];
  return <div role="status" className="w-full">
    <span className="sr-only">{label}</span>
    <div aria-hidden="true" className="space-y-4 motion-safe:animate-pulse">
      {shape === 'page' && <div className="flex items-center justify-between">
        <div className="h-7 w-1/3 rounded-lg bg-gray-800" />
        <div className="h-11 w-1/5 rounded-xl bg-gray-800" />
      </div>}
      <div className={`grid gap-2.5 ${columns}`}>
        {Array.from({ length: count }, (_, i) => shape === 'calendar'
          ? <div key={i} className="h-14 rounded-lg bg-gray-800 sm:h-20" />
          : <div key={i} className="flex items-center gap-4 rounded-xl border border-gray-800 bg-gray-900 p-3">
            <div className="flex-1 space-y-2">
              <div className={`h-3 rounded bg-gray-700 ${i % 2 ? 'w-1/3' : 'w-1/2'}`} />
              <div className={`rounded bg-gray-800 ${shape === 'form' ? 'h-11' : 'h-3 w-2/3'}`} />
            </div>
            {(shape === 'page' || shape === 'list') && <div className="h-5 w-16 rounded bg-gray-800" />}
          </div>)}
      </div>
    </div>
  </div>;
}
