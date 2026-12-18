import { Document, Model } from "mongoose";

export interface OffenceType {
  offenceType: OffenceEnum;
  offenceDescription?: string;
  commitedOn: Date;
  karmaChange: number;
  newKarma: number;
}

// Stored shape: one document per offence.
export interface IOffence extends OffenceType {
  guildId: string;
  userId: string;
}

export enum OffenceEnum {
  oral,
  written,
  other,
  quest,
}

export interface IOffenceDocument extends IOffence, Document {}
export type IOffencesModel = Model<IOffenceDocument>;
