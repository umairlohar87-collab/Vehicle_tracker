import { route } from "@/lib/api";
import { sendFcmPush } from "@/lib/fcm";
import { normalizePakistanPhone } from "@/lib/phone";
import { prisma } from "@/lib/prisma";
import { shareInclude, toMobileShare } from "@/lib/shares";
import { shareSchema, validationError } from "@/lib/validations/mobile";
import { findOwnedVehicle } from "@/lib/vehicle-access";

async function myPhone(userId: string) {
  return (await prisma.user.findUnique({ where: { id: userId }, select: { phone: true } }))?.phone ?? null;
}

// Shared by me, shared with me (accepted) and invitations waiting for me.
export const GET = route(null, async ({ ctx }) => {
  const phone = await myPhone(ctx.userId);
  const [byMe, toMe] = await Promise.all([
    prisma.vehicleShare.findMany({
      where: { ownerId: ctx.userId },
      include: shareInclude,
      orderBy: { createdAt: "desc" },
    }),
    phone
      ? prisma.vehicleShare.findMany({
          where: { sharedWithPhone: phone, status: { in: ["pending", "accepted"] } },
          include: shareInclude,
          orderBy: { createdAt: "desc" },
        })
      : Promise.resolve([]),
  ]);
  return Response.json({
    byMe: byMe.map(toMobileShare),
    withMe: toMe.filter((s) => s.status === "accepted").map(toMobileShare),
    pending: toMe.filter((s) => s.status === "pending").map(toMobileShare),
  });
});

export const POST = route(null, async ({ ctx, request }) => {
  const parsed = shareSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);

  const phone = normalizePakistanPhone(parsed.data.phone);
  if (!phone) {
    return Response.json(
      { error: "INVALID_PHONE", message: "Enter a valid Pakistani phone number (+92XXXXXXXXXX)." },
      { status: 400 },
    );
  }
  if (phone === (await myPhone(ctx.userId))) {
    return Response.json({ error: "SELF_SHARE", message: "You can’t share with yourself." }, { status: 400 });
  }

  const vehicle = await findOwnedVehicle(ctx, parsed.data.vehicleId);
  if (!vehicle) return Response.json({ error: "VEHICLE_NOT_FOUND" }, { status: 404 });

  const existing = await prisma.vehicleShare.findFirst({
    where: { vehicleId: vehicle.id, sharedWithPhone: phone, status: { in: ["pending", "accepted"] } },
    select: { id: true },
  });
  if (existing) {
    return Response.json(
      { error: "ALREADY_SHARED", message: `This vehicle is already shared with ${phone}.` },
      { status: 409 },
    );
  }

  const share = await prisma.vehicleShare.create({
    data: { vehicleId: vehicle.id, ownerId: ctx.userId, sharedWithPhone: phone, role: parsed.data.role },
    include: shareInclude,
  });

  const recipient = await prisma.user.findUnique({ where: { phone }, select: { fcmToken: true } });
  if (recipient?.fcmToken) {
    await sendFcmPush([recipient.fcmToken], {
      title: "Vehicle shared with you",
      body: `${share.owner.name ?? "Someone"} invited you to ${vehicle.plate} as ${share.role}.`,
      data: { type: "SHARE_INVITE", shareId: share.id },
    });
  }

  return Response.json({ share: toMobileShare(share) }, { status: 201 });
});
