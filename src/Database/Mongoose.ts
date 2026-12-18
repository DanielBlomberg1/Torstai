
import { Guild, GuildMember, PartialGuildMember, User } from "discord.js";
import configmodel from "./schemas/serverconfig";
import offenceModel from "./schemas/offencesmodel";
import guildModel from "./schemas/guilds";
import { OffenceEnum, OffenceType } from "./schemas/offencesmodel.types";

import {
  addDays,
  getStartOfIsoWeek,
  getStartOfWeek,
} from "../utils/dateUtils";
import {
  AuthLevel,
  GuildData,
  MemberData as MemberData,
} from "./schemas/guilds.types";

import { Print } from "../utils/Print";

export const putOptions = {
  upsert: true,
  new: true,
  setDefaultsOnInsert: true,
};

export const fetchPrefix = async function (id: string) {
  const config = await configmodel.findOne({ guildId: id });
  if (config) {
    return config.commandPrefix;
  }
  return null;
};

export const fetchAutoJoin = async function (id: string) {
  const config = await configmodel.findOne({ guildId: id });
  if (config) {
    return config.autoJoin;
  }

  return null;
};

export const fetchTextChannel = async function (id: string) {
  const config = await configmodel.findOne({ guildId: id });
  if (config) {
    return config.outputChannelId;
  }

  return null;
};

export const putConfiguration = async function (
  gId: string,
  channelId: string,
  prefix: string,
  join: boolean
) {
  const update = {
    guildId: gId,
    outputChannelId: channelId,
    commandPrefix: prefix,
    autoJoin: join,
  };
  const model = await configmodel.findOneAndUpdate(
    { guildId: gId },
    update,
    putOptions
  );
  model?.save();
};

// Inserts new guild to database if it doesn't exist
export const putGuild = async function (guild: Guild | null) {
  if (!guild) return;

  if ((await guildModel.find({ guildId: guild.id }).count()) === 0) {
    const guildData = await getGuildData(guild);

    await guildModel.insertMany(guildData);

    Print("Added new guild " + guild.name + " to database");
  } else {
    Print(
      "Tried adding guild " + guild.name + " to database, but it already exists"
    );
  }
};

export const addGuildMember = async function (member: GuildMember) {
  const memberData = getMemberData(member);

  await guildModel.updateOne(
    { guildId: member.guild.id },
    { $push: { users: memberData } }
  );

  Print("Added new guild member " + member.user.username + " to the database");
};

export const removeGuildMember = async function (
  member: GuildMember | PartialGuildMember
) {
  const query = { guildId: member.guild.id, "users.userId": member.id };
  const update = {
    active: false,
    authLevel: AuthLevel.NONE,
  };

  await guildModel.updateOne(query, {
    $set: {
      "users.$.active": update.active,
      "users.$.authLevel": update.authLevel,
    },
  });

  Print(
    "Deactivated guild member: " + member.user.username + "  from database"
  );
};

export const updateGuildMember = async function (member: GuildMember) {
  const query = { guildId: member.guild.id, "users.userId": member.id };
  const update = {
    id: member.id,
    tag: member.user.tag,
    username: member.user.username,
    nickname: member.nickname || member.user.username,
    avatarURL:
      member.user.avatarURL() ||
      "https://cdn.discordapp.com/embed/avatars/0.png",
    bot: member.user.bot,
  };

  await guildModel.updateOne(query, {
    $set: {
      "users.$.id": update.id,
      "users.$.tag": update.tag,
      "users.$.username": update.username,
      "users.$.nickname": update.nickname,
      "users.$.avatarURL": update.avatarURL,
      "users.$.bot": update.bot,
    },
  });

  Print("Updated user " + member.user.username);
};

export const updateGuildData = async function (guild: Guild) {
  Print("Updating guild " + guild.name);

  const update = {
    guildId: guild.id,
    name: guild.name,
    iconURL: guild.iconURL() || "",
  };

  const model = await guildModel.findOneAndUpdate(
    { guildId: guild.id },
    update,
    putOptions
  );

  model?.save();
};

const getGuildData = async function (guild: Guild): Promise<GuildData> {
  const members = await guild.members.fetch();

  const memberData: MemberData[] = [];

  members.forEach((member) => {
    memberData.push(getMemberData(member));
  });

  const guildData: GuildData = {
    guildId: guild.id,
    name: guild.name,
    iconURL:
      guild.iconURL() || "https://cdn.discordapp.com/embed/avatars/0.png",
    users: memberData,
  };

  return guildData;
};

const getMemberData = function (member: GuildMember): MemberData {
  const userData: MemberData = {
    userId: member.id,
    tag: member.user.tag,
    username: member.user.username,
    nickname: member.nickname || member.user.username,
    avatarURL:
      member.user.avatarURL() ||
      "https://cdn.discordapp.com/embed/avatars/0.png",
    bot: member.user.bot,
    active: true,
    authLevel: AuthLevel.KARHU,
  };

  return userData;
};

const BASE_KARMA = 1500;

// Sum of karma changes for a user within [from, to).
const sumKarmaChange = async function (
  guildId: string,
  userId: string,
  from: Date,
  to: Date
) {
  const [result] = await offenceModel.aggregate<{ total: number }>([
    { $match: { guildId, userId, commitedOn: { $gte: from, $lt: to } } },
    { $group: { _id: null, total: { $sum: "$karmaChange" } } },
  ]);
  return result?.total ?? 0;
};

export const putOffence = async function (
  guild: Guild,
  user: User,
  off: OffenceType,
  karmagained: number
) {
  // Weekly karma resets to BASE_KARMA every week, so newKarma is the
  // running total for the week the offence was committed in.
  const weekStart = getStartOfWeek(off.commitedOn);
  const weekTotal = await sumKarmaChange(
    guild.id,
    user.id,
    weekStart,
    off.commitedOn
  );

  await offenceModel.create({
    guildId: guild.id,
    userId: user.id,
    offenceType: off.offenceType,
    offenceDescription: off.offenceDescription,
    commitedOn: off.commitedOn,
    newKarma: BASE_KARMA + weekTotal + karmagained,
    karmaChange: karmagained,
  });
};

const fetchStandingsBetween = async function (
  guild: Guild,
  from: Date,
  to: Date
) {
  const rows = await offenceModel.aggregate<{ _id: string; total: number }>([
    { $match: { guildId: guild.id, commitedOn: { $gte: from, $lt: to } } },
    { $group: { _id: "$userId", total: { $sum: "$karmaChange" } } },
  ]);

  const userlist = rows
    .filter((r) => r._id)
    .map((r) => ({ userId: r._id, karma: BASE_KARMA + r.total }));

  userlist.sort((a, b) => b.karma - a.karma);

  return userlist;
};

// returns current weeks standings
export const fetchStandings = async function (guild: Guild) {
  const from = getStartOfWeek();
  return fetchStandingsBetween(guild, from, addDays(from, 7));
};

export const fetchStandingsForGivenWeek = async function (
  guild: Guild,
  week: number,
  year: number
) {
  const from = getStartOfIsoWeek(year, week);
  return fetchStandingsBetween(guild, from, addDays(from, 7));
};

export const fetchOffencesForUser = async function (guild: Guild, user: User) {
  const from = getStartOfWeek();

  const offs: OffenceType[] = await offenceModel
    .find({
      guildId: guild.id,
      userId: user.id,
      commitedOn: { $gte: from, $lt: addDays(from, 7) },
      offenceType: { $ne: OffenceEnum.other },
    })
    .sort({ commitedOn: -1 })
    .lean();

  return offs;
};

export const fetchGoodDeeds = async function () {
  const offs: OffenceType[] = await offenceModel
    .find({ offenceType: OffenceEnum.other })
    .lean();

  return offs;
};

export const getServerAdminName = async function (guild: Guild) {
  return (await guild.fetchOwner()).user.username;
};
