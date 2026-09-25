'use client';

import { useEffect } from 'react';

import { useAuth } from '@/hooks/use-auth';
import { useTheme } from '@/hooks/use-theme';
import { NOVA_UI_ENABLED } from '@/lib/themes';

/**
 * The database is authoritative after sign-in, while the root provider keeps
 * a local copy so the next paint is instant. This headless bridge deliberately
 * lives inside AuthProvider instead of coupling the global theme provider to
 * Supabase.
 */
export function ExperienceProfileSync() {
  const { profile, profileLoading } = useAuth();
  const { experience, setExperience } = useTheme();

  useEffect(() => {
    if (!NOVA_UI_ENABLED || profileLoading || !profile) return;
    if (profile.ui_experience !== experience) {
      setExperience(profile.ui_experience);
    }
  }, [experience, profile, profileLoading, setExperience]);

  return null;
}
