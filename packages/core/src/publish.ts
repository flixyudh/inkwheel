import type { RtToClient } from '@inkwheel/proto';
import { vk } from './valkey.js';

/** Fan-out channels between services and realtime replicas (Backend spec: Realtime socket). */
export const RT_PLAYER = (id: string) => `rt:player:${id}`;
export const RT_CHAT = (channel: string) => `rt:chat:${channel}`;
export const RT_BROADCAST = 'rt:broadcast';

export async function toPlayer(playerId: string, msg: RtToClient): Promise<void> {
  await vk().publish(RT_PLAYER(playerId), JSON.stringify(msg));
}

export async function toAll(msg: RtToClient): Promise<void> {
  await vk().publish(RT_BROADCAST, JSON.stringify(msg));
}

export async function toChat(channel: string, msg: RtToClient): Promise<void> {
  await vk().publish(RT_CHAT(channel), JSON.stringify(msg));
}
