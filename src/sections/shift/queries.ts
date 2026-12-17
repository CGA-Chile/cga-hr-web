import type { ServerSupabase } from "@/utils/supabase/query";

/**
 * The afternoon shift's colour on the sheet, `#rrggbb`. shift_settings holds a single row, which
 * every member may read: the supervisor paints the sheet with it too.
 */
export async function loadAfternoonColor(supabase: ServerSupabase): Promise<string> {
  const { data, error } = await supabase.from("shift_settings").select("afternoon_color").is("deleted_at", null).single();
  if (error) throw error;
  return data.afternoon_color;
}
