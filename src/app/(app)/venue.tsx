import { useCallback, useEffect, useState } from "react";

import { Screen } from "@/components/layout";
import { Badge, type BadgeVariant, Button, Card, EmptyState, Header, Input, Text, useToast } from "@/components/ui";
import { useAction } from "@/hooks/use-action";
import { api } from "@/lib/api";
import { goBack } from "@/lib/navigation";
import { View } from "react-native";

/** What the API gives café staff: deliberately only email + accept time per guest. */
type Reservation = {
  id: string;
  venueName: string;
  eventAt: string;
  status: "pending" | "confirmed" | "cancelled";
  notes: string | null;
  people: number;
  guests: { email: string; acceptedAt: string | null }[];
};

const statusBadge: Record<Reservation["status"], { label: string; variant: BadgeVariant }> = {
  pending: { label: "Waiting for you", variant: "warning" },
  confirmed: { label: "Accepted", variant: "success" },
  cancelled: { label: "Cancelled", variant: "neutral" },
};

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Café dashboard: upcoming coffee-talk tables at the cafés this user works at. */
export default function VenueDashboardPage() {
  const run = useAction();
  const toast = useToast();
  const [reservations, setReservations] = useState<Reservation[] | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});

  const load = useCallback(async () => setReservations(await api<Reservation[]>("/venue/reservations")), []);
  useEffect(() => {
    void run(load, "Could not load reservations");
  }, [load, run]);

  const respond = async (reservation: Reservation, accept: boolean) => {
    const ok = await run(
      () =>
        api(`/venue/reservations/${reservation.id}`, {
          method: "POST",
          body: { accept, notes: notes[reservation.id]?.trim() || null },
        }),
      accept ? "Could not accept" : "Could not decline",
    );
    if (!ok) return;
    toast.show({ title: accept ? "Table accepted" : "Declined — we'll find them another café", variant: "success" });
    await run(load, "Could not reload reservations");
  };

  const upcoming = reservations?.filter((r) => new Date(r.eventAt) > new Date()) ?? [];
  const waiting = upcoming.filter((r) => r.status === "pending").length;

  return (
    <Screen
      header={
        <Header
          title="Reservations"
          subtitle={reservations ? (waiting ? `${waiting} waiting for an answer` : "All answered") : undefined}
          onBack={goBack}
        />
      }
      contentClassName="gap-4">
      {reservations && reservations.length === 0 && (
        <EmptyState emoji="☕" title="No reservations yet" description="Coffee-talk tables at your café show up here." className="flex-1 justify-center" />
      )}
      {reservations?.map((r) => {
        const open = new Date(r.eventAt) > new Date();
        return (
          <Card key={r.id} className="gap-3">
            <View className="flex-row items-start justify-between gap-2">
              <View className="gap-1">
                <Text variant="label">{when(r.eventAt)}</Text>
                <Text variant="caption" tone="muted">
                  {r.venueName} · {r.people} {r.people === 1 ? "person" : "people"}
                </Text>
              </View>
              <Badge label={statusBadge[r.status].label} variant={statusBadge[r.status].variant} />
            </View>
            <View className="gap-1">
              {r.guests.map((guest) => (
                <View key={guest.email} className="flex-row justify-between gap-2">
                  <Text variant="caption" className="flex-1">
                    {guest.email}
                  </Text>
                  <Text variant="caption" tone="muted" className="shrink-0">
                    {guest.acceptedAt ? `accepted ${when(guest.acceptedAt)}` : "not confirmed yet"}
                  </Text>
                </View>
              ))}
            </View>
            {r.notes && (
              <Text variant="caption" tone="muted">
                Note: {r.notes}
              </Text>
            )}
            {open && (
              <>
                <Input
                  label="Note for the group (optional)"
                  placeholder="e.g. Table by the window"
                  maxLength={500}
                  value={notes[r.id] ?? ""}
                  onChangeText={(value) => setNotes((current) => ({ ...current, [r.id]: value }))}
                />
                <View className="flex-row gap-2">
                  {r.status !== "confirmed" && (
                    <Button title="Accept" leftIcon="checkmark-circle-outline" className="flex-1" onPress={() => respond(r, true)} />
                  )}
                  <Button title="Decline" variant="outline" className="flex-1" onPress={() => respond(r, false)} />
                </View>
              </>
            )}
          </Card>
        );
      })}
    </Screen>
  );
}
