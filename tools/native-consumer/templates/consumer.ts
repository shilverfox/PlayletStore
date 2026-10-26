import {
  ConnectivityObserver,
  validateConnectivity,
  permitsPrefetch,
  type Observation,
} from "@foundation/connectivity";
export function connect(
  binding: ConstructorParameters<typeof ConnectivityObserver>[0],
  events: ConstructorParameters<typeof ConnectivityObserver>[1],
  receive: (value: Observation) => void,
) {
  const observer = new ConnectivityObserver(binding, events);
  observer.subscribe(receive);
  return observer;
}
export const validate = (input: unknown): boolean =>
  permitsPrefetch(validateConnectivity(input));
