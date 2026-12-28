'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import BuilderLoading from '@/components/BuilderLoading';
import { useAuthStore } from '@/stores/useAuthStore';

/**
 * Shown to signed-in users without a role. Reloads the role once, since a
 * migration may just have assigned it, then explains that they have no access.
 */
export default function AccessChecker() {
  const email = useAuthStore((state) => state.user?.email);
  const signOut = useAuthStore((state) => state.signOut);
  const refreshRole = useAuthStore((state) => state.refreshRole);

  const [isChecking, setIsChecking] = useState(true);

  // Prevents a second check from React Strict Mode
  const hasRunRef = useRef(false);

  const handleCheck = useCallback(async () => {
    setIsChecking(true);
    await refreshRole();
    setIsChecking(false);
  }, [refreshRole]);

  useEffect(() => {
    if (hasRunRef.current) return;
    hasRunRef.current = true;
    handleCheck();
  }, [handleCheck]);

  if (isChecking) {
    return <BuilderLoading message="Checking access..." />;
  }

  return (
    <div className="fixed inset-0 z-[100] bg-neutral-950 flex items-center justify-center">
      <div className="max-w-md w-full mx-4 flex items-center text-center flex-col gap-1">
        <Label size="sm">You don&apos;t have access to this project</Label>
        <Label variant="muted" size="sm">
          Ask the project owner to give {email || 'your account'} a role in Settings → Users.
        </Label>
        <div className="w-full max-w-xs grid grid-cols-2 gap-3 mt-2">
          <Button onClick={handleCheck}>Check again</Button>
          <Button variant="secondary" onClick={signOut}>Sign out</Button>
        </div>
      </div>
    </div>
  );
}
