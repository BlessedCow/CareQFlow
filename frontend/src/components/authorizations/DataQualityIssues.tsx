export function DataQualityIssues({ issues }: { issues?: string[] }) {
  if (!Array.isArray(issues) || !issues.length || issues.some((item) => typeof item !== "string")) {
    return null;
  }
  return (
    <details className="mt-2 whitespace-normal rounded border border-amber-500/60 p-2 text-xs font-normal">
      <summary className="cursor-pointer font-medium">Data quality checks ({issues.length})</summary>
      {issues.map((issue) => <p key={issue} className="mt-1">{issue}</p>)}
    </details>
  );
}
