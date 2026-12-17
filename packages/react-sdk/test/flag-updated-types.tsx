import { FlagUpdatedEvent, FlagValue, useOnEvent } from "@reflag/react-sdk";

export function FlagUpdatedTypes() {
  useOnEvent("flagUpdated", (update) => {
    const event: FlagUpdatedEvent = update;
    const key: string = event.key;
    void key;

    if (event.flag) {
      const value: FlagValue | undefined = event.flag.value;
      void value;
    }

    // @ts-expect-error removed flags must be handled before reading their values
    void event.flag.value;
  });
  // @ts-expect-error the new event is per flag, not a value snapshot event
  useOnEvent("flagValuesUpdated", () => undefined);

  return null;
}
