import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { discountStatus, type MemberDiscount } from "@/lib/member-discounts";

// Discount tables are optional on older clubs and absent from the generated
// types. Narrow the existing RLS client to the two read shapes used here.
type DiscountRead<Row> = {
  Row: Row & { club_id: string };
  Insert: never;
  Update: never;
  Relationships: [];
};
type DiscountSchema = {
  public: {
    Tables: {
      member_discount_assignments: DiscountRead<{ discount_id: string | null; member_id: string }>;
      member_discounts: DiscountRead<MemberDiscount>;
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
  };
};
const discounts = supabase as unknown as Pick<SupabaseClient<DiscountSchema>, "from">;

// The checkout RPC verifies catalog prices. An assignment can be read for the
// operator's review, but is never evidence that a discount has been applied.
export function useOrderDiscount(clubId: string | null, memberId: string) {
  const [discount, setDiscount] = useState<number | null | undefined>();
  useEffect(() => {
    if (!clubId) return;
    let active = true;
    setDiscount(undefined);
    async function read() {
      const assignment = await discounts
        .from("member_discount_assignments")
        .select("discount_id")
        .eq("club_id", clubId!)
        .eq("member_id", memberId)
        .maybeSingle();
      if (assignment.error) throw assignment.error;
      const assigned = assignment.data;
      if (!assigned || assigned.discount_id === null) return 0;
      if (!assigned.discount_id) throw Error();
      const { data, error } = await discounts
        .from("member_discounts")
        .select("id,name,percentage_basis_points,active,valid_from,valid_until")
        .eq("club_id", clubId!)
        .eq("id", assigned.discount_id)
        .maybeSingle();
      const row = data;
      if (error || !row || row.id !== assigned.discount_id || typeof row.active !== "boolean")
        throw Error();
      const points = row.percentage_basis_points;
      if (!Number.isInteger(points) || points < 1 || points > 10000) throw Error();
      return discountStatus(row) === "Activo" ? points : 0;
    }
    void read()
      .then((value) => {
        if (active) setDiscount(value);
      })
      .catch(() => {
        if (active) setDiscount(null);
      });
    return () => {
      active = false;
    };
  }, [clubId, memberId]);
  return clubId ? discount : null;
}
