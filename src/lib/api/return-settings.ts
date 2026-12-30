import { useQuery } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import { useCurrentProfile } from "@/lib/api/session";
import type { LostReasonCode } from "@/lib/lost-reasons";

export type ReturnSettings = {
  /** Motivo ausente = o lead não volta sozinho. */
  lost_return_days: Partial<Record<LostReasonCode, number>>;
  handoff_followup_days: number;
  sample_followup_days: number;
  delivery_followup_days: number;
  default_recurrence_days: number;
};

export const RETURN_SETTINGS_KEY = "return-settings";

export function useReturnSettings() {
  const { data: profile } = useCurrentProfile();
  return useQuery({
    queryKey: [RETURN_SETTINGS_KEY, profile?.tenant_id],
    enabled: !!profile?.tenant_id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("tenant_commercial_settings")
        .select(
          "lost_return_days, handoff_followup_days, sample_followup_days, delivery_followup_days, default_recurrence_days",
        )
        .eq("tenant_id", profile!.tenant_id)
        .single();
      if (error) throw error;
      return data as unknown as ReturnSettings;
    },
  });
}
