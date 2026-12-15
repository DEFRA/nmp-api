const { AppDataSource } = require("../db/data-source");
const { CropEntity } = require("../db/entity/crop.entity");
const { FieldEntity } = require("../db/entity/field.entity");
const { FieldExtensionEntity } = require("../db/entity/field-extension.entity");
const boom = require("@hapi/boom");

const fieldUpdateMethods = {
  async updateField(payload, userId, fieldId, request) {
    const update = await AppDataSource.transaction(async (transactionalManager) => {
      const { Field: updatedFieldData, PreviousCroppings } = payload;
      const { ID, CreatedByID, CreatedOn, EncryptedFieldId, ...dataToUpdate } =
        updatedFieldData;
      const originalField = await this.getOriginalField(
        transactionalManager,
        fieldId,
      );
      if (!originalField) {
        throw boom.notFound(`Field with ID ${fieldId} not found`);
      }
      const isSensitiveChange = await this.hasSensitiveFieldChanged(
        payload.Field,
        originalField,
      );
      const { previousCroppings, recommendationYear } =
        await this.processPreviousCroppings(
          transactionalManager,
          PreviousCroppings,
          fieldId,
          userId,
        );

      const updateResult = await transactionalManager.update(
        FieldEntity,
        fieldId,
        {
          ...dataToUpdate,
          ModifiedByID: userId,
          ModifiedOn: new Date(),
        },
      );

      if (updateResult.affected === 0) {
        throw boom.notFound(`Field with ID ${fieldId} not found`);
      }
      const updatedField = await transactionalManager.findOne(FieldEntity, {
        where: { ID: fieldId },
      });
      await this.saveFieldExtension(transactionalManager, fieldId, request, true);
      return {
        result: {
          Field: updatedField,
          PreviousCroppings: previousCroppings,
        },
        isSensitiveChange,
        recommendationYear,
      };
    });

    if (update.isSensitiveChange) {
      await AppDataSource.transaction((manager) =>
        this.handleSensitiveFieldChange(manager, fieldId, request, userId),
      );
    } else if (update.recommendationYear != null) {
      this.updatingFutureRecommendations.updateRecommendationsForField(
        fieldId,
        update.recommendationYear,
        request,
        userId,
      ).catch((error) => {
        console.error(`Failed to update recommendations for field ${fieldId}:`, error);
      });
    }else{
      console.log(`No sensitive change and no recommendation year for field ${fieldId}`);
    }

    return update.result;
  },

  async getOriginalField(transactionalManager, fieldId) {
    const field = await transactionalManager.findOne(FieldEntity, {
      where: { ID: fieldId },
    });

    if (!field) {
      console.log(`Field with ID ${fieldId} not found`);
    }

    return field;
  },

  async hasSensitiveFieldChanged(payload, originalField) {
    const sensitiveFields = [
      "TotalArea",
      "CroppedArea",
      "ManureNonSpreadingArea",
      "IsWithinNVZ",
      "IsAbove300SeaLevel",
      "SoilTypeID",
      "SoilReleasingClay",
      "SoilOverChalk",
      "NVZProgrammeID",
      "PscIndexID"
    ];

    return sensitiveFields.some((field) => {
      if (payload[field] === 0) {
        payload[field] = null;
      }

      if (originalField[field] === 0) {
        originalField[field] = null;
      }
      if (payload[field] === null && originalField[field] === null) {
        console.log(`true`);
      }

      return (
        payload[field] !== undefined && payload[field] !== originalField[field]
      );
    });
  },

  async handleSensitiveFieldChange(
    transactionalManager,
    fieldId,
    request,
    userId,
  ) {
    const crops = await transactionalManager.find(CropEntity, {
      where: { FieldID: fieldId },
    });
    if (!crops.length) {
      return;
    }
    const oldestCrop = crops.reduce(
      (oldest, current) => (current.Year < oldest.Year ? current : oldest),
      crops[0],
    );
    await this.currentAndFuture.regenerateCurrentAndFutureRecommendations(
      oldestCrop,
      transactionalManager,
      request,
      userId,
    );
    this.ProcessFutureManuresForWarnings.processWarningsByField(
      fieldId,
      userId,
    ).catch((error) => {
      console.error(
        `Error processing warning recalculation for field ${fieldId}:`,
        error,
      );
    });
  },

  async getUpdatedField(transactionalManager, fieldId) {
    return transactionalManager.findOne(FieldEntity, {
      where: { ID: fieldId },
    });
  },

  async updateFieldEntity(transactionalManager, fieldId, dataToUpdate, userId) {
    await transactionalManager.update(FieldEntity, fieldId, {
      ...dataToUpdate,
      ModifiedByID: userId,
      ModifiedOn: new Date(),
    });
  },

  async updateOnlyField(payload, userId, request) {
    const update = await AppDataSource.transaction(async (transactionalManager) => {
      const { ID, CreatedByID, CreatedOn, EncryptedFieldId, ...dataToUpdate } =
        payload;

      const originalField = await this.getOriginalField(
        transactionalManager,
        ID,
      );
      if (!originalField) {
        throw boom.notFound(`Field with ID ${ID} not found`);
      }

      const isSensitiveChange = await this.hasSensitiveFieldChanged(
        payload,
        originalField,
      );

      await this.updateFieldEntity(
        transactionalManager,
        ID,
        dataToUpdate,
        userId,
      );

      await this.saveFieldExtension(transactionalManager, ID, request, true);
      const updatedField = await this.getUpdatedField(transactionalManager, ID);
      return { result: { Field: updatedField }, isSensitiveChange };
    });

    if (update.isSensitiveChange) {
      await AppDataSource.transaction((manager) =>
        this.handleSensitiveFieldChange(manager, payload.ID, request, userId),
      );
    }

    return update.result;
  },

  async deleteFieldAndRelatedEntities(fieldId) {
    // Check if the field exists
    const fieldToDelete = await this.repository.findOne({
      where: { ID: fieldId },
    });

    // If the field does not exist, throw a not found error
    if (fieldToDelete == null) {
      throw boom.notFound(`Field with ID ${fieldId} not found`);
    }

    await AppDataSource.transaction(async (manager) => {
      await manager.delete(FieldExtensionEntity, { FieldID: fieldId });
      const storedProcedure = "EXEC dbo.spFields_DeleteFields @fieldId = @0";
      await manager.query(storedProcedure, [fieldId]);
    });
  },
};

module.exports = { fieldUpdateMethods };
