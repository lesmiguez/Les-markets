export default function Stub({ sub }: { sub: string }) {
  return <div className="state" style={{ minHeight: 240 }}><b>system</b><span>{sub}</span></div>;
}
