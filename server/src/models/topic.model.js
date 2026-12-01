import mongoose from "mongoose";

const topicSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 50,
    },

    normalizedName: {
      type: String,
      required: true,
      select: false,
    },

    description: {
      type: String,
      trim: true,
      maxlength: 500,
      default: null,
    },

    parentTopicId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Topic",
      default: null,
    },
  },
  { timestamps: true, autoCreate: false, autoIndex: false }
);

topicSchema.pre("validate", function () {
  if (this.isModified("name") && this.name) {
    this.normalizedName = this.name.trim().toLowerCase();
  }
});

topicSchema.index(
  { userId: 1, parentTopicId: 1, normalizedName: 1 },
  { unique: true }
);

const Topic = mongoose.model("Topic", topicSchema);

export default Topic;
