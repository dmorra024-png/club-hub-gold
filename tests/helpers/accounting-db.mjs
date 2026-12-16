import { readFile } from "node:fs/promises";
import { separationBootstrapSql, separationInitializationSql, uid } from "./separation-db.mjs";

// Ordered, complete source files only. Rehearse on an empty, disposable database.
// The pilot snapshot already incorporates the first 29 migrations through 20261106100000.
export const accountingSchemaFiles = [
  "supabase/migrations/20261106150000_platform_club_separation.sql",
  "supabase/migrations/20261107120000_catalog_lifecycle.sql",
  "supabase/migrations/20261107123000_membership_payment_flow.sql",
  "supabase/migrations/20261107180000_catalog_decimal_prices.sql",
  "docs/sql/SNOOP_ADMINISTRATIVE_RECORDS_PROPOSED.sql",
  "docs/sql/SNOOP_FINANCIAL_REVERSALS_PROPOSED.sql",
  "docs/sql/SNOOP_STOCK_REVERSALS_PROPOSED.sql",
  "docs/sql/SNOOP_CASH_SESSION_AUDIT_PROPOSED.sql",
  "docs/sql/SNOOP_MEMBER_DISCOUNTS_PROPOSED.sql",
  "docs/sql/SNOOP_CLUB_MERMA_POLICY_REVIEW.sql",
  "docs/sql/SNOOP_ORDER_PAYMENT_MERMA_PILOT_REVIEW.sql",
  "docs/sql/SNOOP_ALMACEN_DISPENSARIO_REVIEW_ONLY.sql",
  "docs/sql/SNOOP_ALMACEN_PRECISION_FIX.sql",
  "docs/sql/SNOOP_LOCATED_PRODUCT_CREATION_PILOT.sql",
  "docs/sql/SNOOP_FINANZAS_V1_PILOT.sql",
  "docs/sql/SNOOP_INVENTORY_COST_REPORT_PILOT.sql",
  "docs/sql/SNOOP_PRODUCT_ECONOMICS_REPORT_PILOT.sql",
  "apps/socio/schema/REVIEW_ONLY.sql",
  "apps/socio/schema/WALLET_TOPUP_REVIEW_ONLY.sql",
  "apps/socio/schema/WALLET_CLUB_CONFIGURATION_REVIEW_ONLY.sql",
  "apps/socio/schema/WALLET_STAFF_STATUS_REVIEW_ONLY.sql",
  "apps/socio/schema/WALLET_ORDER_SETTLEMENT_REVIEW_ONLY.sql",
  "apps/socio/schema/WALLET_ATOMIC_ORDER_INTEGRATION_REVIEW_ONLY.sql",
  "apps/socio/schema/WALLET_CASH_EVIDENCE_REVIEW_ONLY.sql",
  "docs/sql/SNOOP_WALLET_CREDIT_ONLY_TOPUP_METHODS_REVIEW.sql",
  "docs/sql/SNOOP_WALLET_TOPUP_VOID_REVIEW.sql",
  "supabase/migrations/20261216065235_accounting_integrity.sql",
  "supabase/migrations/20261216070746_stock_precision_and_ledger_scope.sql",
  "supabase/migrations/20261216072102_cash_session_consistency.sql",
  "supabase/migrations/20261216072641_wallet_member_lock_order.sql",
];
export async function accountingFixtureSql(files = accountingSchemaFiles) {
  const sources = await Promise.all(files.map((file) => readFile(file, "utf8")));
  return [separationBootstrapSql, await separationInitializationSql(), ...sources].join("\n");
}

export const accountingSeedSql = `
insert into auth.users(id,email) values
 ('${uid(1)}','admin@example.test'), ('${uid(2)}','other@example.test'),
 ('${uid(3)}','cashier@example.test'), ('${uid(4)}','reports@example.test');
insert into public.clubs(id,name,slug) values
 ('${uid(101)}','Synthetic A','synthetic-a'), ('${uid(102)}','Synthetic B','synthetic-b');
insert into public.user_roles(user_id,club_id,role,permissions) values
 ('${uid(1)}','${uid(101)}','admin','{}'), ('${uid(2)}','${uid(102)}','admin','{}'),
 ('${uid(3)}','${uid(101)}','collaborator','{manage_members,use_cash}'),
 ('${uid(4)}','${uid(101)}','collaborator','{view_reports}');
insert into public.members(id,club_id,first_name,last_name,birth_date,dni_number,expires_at,dni_photo_path,signature_path,contract_signed_at,contract_version) values
 ('${uid(501)}','${uid(101)}','Socio','Prueba','1990-01-01','SYNTHETIC-A','2099-12-31','dni-a','signature-a',now(),'synthetic'),
 ('${uid(502)}','${uid(102)}','Socio','Otro','1991-04-04','SYNTHETIC-B','2099-12-31','dni-b','signature-b',now(),'synthetic');
insert into public.product_categories(id,club_id,name,unit_type) values
 ('${uid(201)}','${uid(101)}','Gramos','gr'), ('${uid(202)}','${uid(102)}','Otro','gr'),
 ('${uid(203)}','${uid(101)}','Unidad','unit');
insert into public.products(id,club_id,category_id,name,stock,buy_price,sell_price) values
 ('${uid(301)}','${uid(101)}','${uid(201)}','Té',10,3.50,12.00),
 ('${uid(302)}','${uid(102)}','${uid(202)}','Otro',20,2.50,8),
 ('${uid(303)}','${uid(101)}','${uid(203)}','Vaso',4,1.50,2.50);
insert into public.stock_movements(club_id,product_id,delta,reason,created_by)
 select club_id,id,stock,'initial_stock',case when club_id='${uid(101)}'
  then '${uid(1)}'::uuid else '${uid(2)}'::uuid end from public.products;
`;
export const gramLine = {
  product_id: uid(301),
  product_name: "Té",
  unit_type: "gr",
  quantity: 1.25,
  merma: 0.045,
  unit_price_cents: 1200,
  line_total_cents: 1500,
};
export const unitLine = {
  product_id: uid(303),
  product_name: "Vaso",
  unit_type: "unit",
  quantity: 1,
  merma: 0,
  unit_price_cents: 250,
  line_total_cents: 250,
};
