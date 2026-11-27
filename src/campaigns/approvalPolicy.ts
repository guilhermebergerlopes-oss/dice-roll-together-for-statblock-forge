/**
 * Determines whether a campaign member must submit a character sheet for GM review.
 * A first roster entry always requires review, even if the player has an approved
 * profile from an unrelated ordinary session. Later returns retain campaign approval;
 * an empty approved-profile set still requires review (for example, after revocation).
 */
export function campaignSheetApprovalRequired(input: {
  isCampaignMember: boolean;
  isFirstCampaignEntry: boolean;
  approvedProfileCount: number;
}): boolean {
  return input.isCampaignMember
    && (input.isFirstCampaignEntry || input.approvedProfileCount === 0);
}
