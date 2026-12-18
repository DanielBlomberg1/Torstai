import { Schema, model } from "mongoose";
import { IOffencesModel } from "./offencesmodel.types";

// One document per offence.
const offences = new Schema({
  guildId: String,
  userId: String,
  offenceType: Number,
  offenceDescription: String,
  commitedOn: Date,
  newKarma: Number,
  karmaChange: Number,
});

offences.index({ guildId: 1, userId: 1, commitedOn: -1 });
offences.index({ guildId: 1, commitedOn: -1 });

const offenceModel = model<IOffencesModel>("Offences", offences, "offences");

export default offenceModel;
