import { useEffect, useState } from "react";
import { subscribeLoad } from "@/lib/loadStatus";

/** True while a read on this screen has failed, so a blank cannot be taken to mean "none". */
export function useLoadFailed(): boolean {
  const [failed, setFailed] = useState(false);
  useEffect(() => subscribeLoad((status) => {
    setFailed(status.failed > 0);
  }), []);
  return failed;
}
