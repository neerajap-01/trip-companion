/**
 * An amount of money where the number is the thing to read and the currency's letters follow,
 * a little smaller: 1,000 NPR. Takes the text exactly as `formatMoney` writes it.
 */
export function Amount({ text }: { text: string }) {
  const at = text.lastIndexOf(' ');
  if (at < 0) return <>{text}</>;
  return (
    <span className="whitespace-nowrap">
      {text.slice(0, at)}{' '}
      <span className="text-[0.62em] font-semibold tracking-wide">{text.slice(at + 1)}</span>
    </span>
  );
}
