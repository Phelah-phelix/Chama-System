// Small formatting helpers shared by outbound text (SMS / USSD).

/** Format a number as Kenyan Shillings, e.g. ksh(1500) -> "KES 1,500". */
export function ksh(n) {
  const v = Number(n || 0);
  return "KES " + v.toLocaleString("en-KE", { maximumFractionDigits: 0 });
}
