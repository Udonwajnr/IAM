/**
 * How invitations reach people. An email provider becomes a third
 * implementation of this contract, chosen in server.js.
 *
 * @typedef {object} InvitationDelivery
 * @property {boolean} isAvailable When false, invitations are refused up front,
 *   because one that cannot be delivered is of no use to anyone.
 * @property {(message: InvitationMessage) => Promise<{ developmentUrl?: string }>} deliver
 *   Rejects when the message could not be handed over. Must not log the URL,
 *   which contains the token.
 *
 * @typedef {object} InvitationMessage
 * @property {string} to
 * @property {string} organizationName
 * @property {string | null} inviterName
 * @property {string} url
 * @property {Date} expiresAt
 */

/** @type {InvitationDelivery} */
export const unavailableDelivery = {
  isAvailable: false,
  deliver: async () => {
    throw new Error('No invitation delivery is configured');
  },
};

/**
 * Hands the URL back to the inviter instead of sending it. For development
 * only: whoever invites someone could otherwise accept in their place. The
 * environment schema refuses to enable it in production.
 *
 * @type {InvitationDelivery}
 */
export const developmentDelivery = {
  isAvailable: true,
  deliver: async ({ url }) => ({ developmentUrl: url }),
};
