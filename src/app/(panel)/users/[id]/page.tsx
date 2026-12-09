import { Suspense } from "react";
import { Spinner } from "@/components/ui";
import { UserDetail } from "@/components/user-detail";

// The id is only known at request time, so the client component that reads it
// (useParams) has to sit under a Suspense boundary.
export default function UserPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <UserDetail />
    </Suspense>
  );
}
