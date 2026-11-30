/** Exact model-facing monetary presentation. Ledger and UI values remain unchanged. */
const centsKeys: Record<string,string> = {
  cents:"euros", orderCents:"orderEuros", feeCents:"feeEuros", recordedCents:"recordedEuros",
  openingCents:"openingEuros", countedCents:"countedEuros", balanceCents:"balanceEuros",
  opening_cash_cents:"opening_cash_euros", closing_cash_cents:"closing_cash_euros",
  price_cents:"price_euros", amount_cents:"amount_euros", total_cents:"total_euros",
};
function euro(value: unknown): string|null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value)) throw Error("VOICE_READ_INVALID_MONEY");
  const sign=value<0?"-":"", n=Math.abs(value);
  return sign+Math.floor(n/100)+ "."+String(n%100).padStart(2,"0");
}
export function gervisSpokenRead(value: unknown, cashSession=false): unknown {
  if (Array.isArray(value)) return value.map(v=>gervisSpokenRead(v,cashSession));
  if (!value || typeof value!=="object") return value;
  const out:Record<string,unknown>={};
  for(const [key,v] of Object.entries(value)){
    const target=Object.hasOwn(centsKeys,key) ? centsKeys[key] : cashSession && ["cash","expected","difference"].includes(key) ? key+"Euros" : undefined;
    if(target) out[target]=euro(v);
    else if(key==="buy_price"||key==="sell_price"){
      if(v===null||v===undefined) out[key+"_euros"]=null;
      else {
        const s=String(v);
        if(!/^\d{1,9}(?:\.\d{1,2})?$/.test(s)) throw Error("VOICE_READ_INVALID_MONEY");
        const [whole,fraction=""]=s.split(".");
        out[key+"_euros"]=whole+"."+fraction.padEnd(2,"0");
      }
    } else out[key]=gervisSpokenRead(v,cashSession);
  }
  return out;
}
