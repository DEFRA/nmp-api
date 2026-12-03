const { StaticStrings } = require("../shared/static.string");
const PlanService = require("../plan/plan.service");
const { CropService } = require("./crop.service");
const boom = require("@hapi/boom");
const { StatusCodeMapper } = require("../constants/http-status-codes-mapper");

class CropController {
  #request;
  #h;
  #cropService;
  #planService;

  constructor(request, h) {
    this.#request = request;
    this.#h = h;
    this.#cropService = new CropService();
    this.#planService = new PlanService();
  }

  async getCropsPlansByHarvestYear() {
    try {
      const { harvestYear } = this.#request.params;
      const { farmId } = this.#request.query;

      const plans = await this.#planService.getPlansByHarvestYear(
        farmId,
        harvestYear,
      );
      return this.#h.response(plans);
    } catch (error) {
      console.error("Error in getCropsPlansByHarvestYear controller:", error);
      return this.#h.response({ error });
    }
  }

  async getCropsPlansCropTypesByHarvestYear() {
    try {
      const { harvestYear } = this.#request.params;
      const { farmId } = this.#request.query;

      const cropTypes =
        await this.#planService.getCropsPlansCropTypesByHarvestYear(
          farmId,
          harvestYear,
        );
      if (cropTypes.length === 0) {
        throw boom.notFound(StaticStrings.HTTP_STATUS_NOT_FOUND);
      }
      return this.#h.response(cropTypes);
    } catch (error) {
      console.error(
        "Error in getCropsPlansCropTypesByHarvestYear controller:",
        error,
      );
      return this.#h.response({ error });
    }
  }
  async getCropsPlansManagementPeriodIdsByHarvestYear() {
    try {
      const { harvestYear } = this.#request.params;
      const { cropGroupName, fieldIds, cropOrder } = this.#request.query;

      const managementPeriodIds =
        await this.#planService.getCropsPlansManagementPeriodIds(
          fieldIds,
          harvestYear,
          cropGroupName,
          cropOrder,
        );
      return this.#h.response(managementPeriodIds);
    } catch (error) {
      console.error(
        "Error in getCropsPlansManagementPeriodIdsByHarvestYear controller:",
        error,
      );
      return this.#h.response({ error });
    }
  }

  async getCropsPlansFieldsByHarvestYearAndCropGroupName() {
    try {
      const { harvestYear } = this.#request.params;
      const { farmId, cropGroupName } = this.#request.query;

      const plans = await this.#planService.getCropsPlanFields(
        farmId,
        harvestYear,
        cropGroupName,
      );
      if (plans.length === 0) {
        throw boom.notFound(StaticStrings.HTTP_STATUS_NOT_FOUND);
      }
      return this.#h.response(plans);
    } catch (error) {
      console.error(
        "Error in getCropsPlansFieldsByHarvestYearAndCropTypeId controller:",
        error,
      );
      return this.#h.response({ error });
    }
  }

  async getCropsByFieldId() {
    try {
      const { fieldId } = this.#request.params;
      const { year, limit } = this.#request.query;
      const parsedYear = Number.parseInt(year, 10);
      const parsedLimit = Number.parseInt(limit, 10);

      const where = { FieldID: fieldId };
      if (Number.isFinite(parsedYear)) {
        where.Year = parsedYear;
      }
      const defaultLimit = 200;
      const safeLimit = Number.isFinite(parsedLimit)
        ? Math.min(Math.max(parsedLimit, 1), 1000)
        : defaultLimit;

      const Crops = await this.#cropService.getBy(where, null, {
        take: safeLimit,
        order: {
          Year: "DESC",
          CropOrder: "ASC",
          ID: "ASC",
        },
      });

      return this.#h.response({ Crops });
    } catch (error) {
      console.error("Error in getCropsByFieldId controller:", error);
      return this.#h.response({ error });
    }
  }

  async getCropsPlansByFarmId() {
    try {
      const { farmId } = this.#request.query;
      const { type } = this.#request.query;

      const confirm = !!type;
      const records = await this.#planService.getPlans(farmId, confirm);
      if (records.length === 0) {
        console.log(StaticStrings.HTTP_STATUS_NOT_FOUND);
      }
      return this.#h.response(records);
    } catch (error) {
      console.error("Error in getCropsPlansByFarmId controller:", error);
      return this.#h.response({ error });
    }
  }

  async createCrop() {
    const { fieldId } = this.#request.params;
    const { Crop, ManagementPeriods } = this.#request.payload;
    const userId = this.#request.userId;
    try {
      const data = await this.#cropService.createCropWithManagementPeriods(
        fieldId,
        Crop,
        ManagementPeriods,
        userId,
      );
      return this.#h.response(data);
    } catch (error) {
      console.error("Error in createCrop controller:", error);
      return this.#h.response({ error });
    }
  }

  async createNutrientsRecommendationForFieldByFieldId() {
    const body = this.#request.payload;
    const userId = this.#request.userId;
    const transaction = null;
    const runAsync = this.#request.query?.async === true;

    if (runAsync) {
      setImmediate(async () => {
        try {
          await this.#planService.createNutrientsRecommendationForField(
            body.Crops,
            userId,
            this.#request,
            transaction,
          );
        } catch (error) {
          console.error(
            "Background createNutrientsRecommendationForField failed:",
            error,
          );
        }
      });

      return this.#h
        .response({
          message: "Recommendation processing started",
          status: "accepted",
        })
    }

    try {
      const data =
        await this.#planService.createNutrientsRecommendationForField(
          body.Crops,
          userId,
          this.#request,
          transaction,
        );
      return this.#h.response(data);
    } catch (error) {
      console.error("Error in createCropPlan:", error);
      return this.#h.response({ error });
    }
  }

  async getCropTypeByFieldAndYear() {
    const { fieldId } = this.#request.params;
    const { year, confirm } = this.#request.query;

    try {
      const cropTypeData =
        await this.#cropService.getCropTypeDataByFieldAndYear(
          fieldId,
          year,
          confirm,
        );
      return this.#h.response(cropTypeData);
    } catch (error) {
      return this.#h.response({ error });
    }
  }

  async getPreviousAndNextCropTypeFlags() {
    const { fieldId } = this.#request.params;
    const { year, cropTypeId } = this.#request.query;

    try {
      const flags = await this.#cropService.getPreviousAndNextCropTypeFlags(
        fieldId,
        year,
        cropTypeId,
      );
      return this.#h.response(flags);
    } catch (error) {
      console.error("Error in getPreviousAndNextCropTypeFlags controller:", error);
      return this.#h.response({ error });
    }
  }

  async getPreviousAndNextCropTypeFlagsByFieldAndYear() {
    const { fieldIds, year } = this.#request.payload;

    try {
      const flags =
        await this.#cropService.getPreviousAndNextCropTypeFlagsByFieldIdsAndYear(
          fieldIds,
          year,
        );
      return this.#h.response(flags);
    } catch (error) {
      console.error(
        "Error in getPreviousAndNextCropTypeFlagsByFieldAndYear controller:",
        error,
      );
      return this.#h.response({ error });
    }
  }

  async getArableCheckByFieldAndYear() {
    const { fieldId } = this.#request.params;
    const { year } = this.#request.query;

    try {
      const result = await this.#cropService.getArableCheckByFieldAndYear(
        fieldId,
        year,
      );
      return this.#h.response(result);
    } catch (error) {
      console.error("Error in getArableCheckByFieldAndYear controller:", error);
      return this.#h.response({ error });
    }
  }

  async getGrassCheckByFieldAndYear() {
    const { fieldId } = this.#request.params;
    const { year } = this.#request.query;

    try {
      const result = await this.#cropService.getGrassCheckByFieldAndYear(
        fieldId,
        year,
      );
      return this.#h.response(result);
    } catch (error) {
      console.error("Error in getGrassCheckByFieldAndYear controller:", error);
      return this.#h.response({ error });
    }
  }

  async updateCropByFieldAndYearAndConfirm() {
    try {
      const { fieldId } = this.#request.params; // Extract fieldId from params
      const { year, confirm } = this.#request.query; // Extract year and confirm from query
      const cropData = this.#request.payload; // Get the crop data from the payload
      const userId = this.#request.userId;

      const cropExists = await this.#cropService.getCrops(
        fieldId,
        year,
        confirm,
        this.#request,
      );
      if (
        cropExists &&
        cropExists.FieldID !== fieldId &&
        cropExists.Year !== year &&
        cropExists.Confirm !== confirm
      ) {
        throw boom.conflict("crop does'nt exist");
      }
      // Assuming you have a service method to update the crop data
      const updatedCrop =
        await this.#cropService.updateCropByFieldYearAndConfirm(
          cropData,
          userId,
          fieldId,
          year,
          confirm,
        );

      if (!updatedCrop) {
        throw boom.notFound("Crop not found or update failed.");
      }

      return this.#h.response(updatedCrop); // Return the updated crop
    } catch (error) {
      console.error(
        "Error in updateCropByFieldAndYearAndConfirm controller:",
        error,
      );
      return this.#h.response({ error }); // Return error response
    }
  }
  async getCropOrganicAndInorganicDetailsByHarvestYearAndFarmId() {
    try {
      const { harvestYear } = this.#request.params;
      const { farmId } = this.#request.query;

      // Call the CropService to fetch organic and inorganic details
      const cropDetails = await this.#cropService.getOrganicAndInorganicDetails(
        farmId,
        harvestYear,
        this.#request,
      );

      if (!cropDetails || cropDetails.length === 0) {
        throw boom.notFound(StaticStrings.HTTP_STATUS_NOT_FOUND);
      }

      return this.#h.response(cropDetails);
    } catch (error) {
      console.error(
        "Error in getCropOrganicAndInorganicDetailsByHarvestYearAndFarmId controller:",
        error,
      );
      return this.#h.response({ error });
    }
  }
  async getCropDataById() {
    try {
      const { id } = this.#request.params;
      const { records } = await this.#cropService.getById(id);

      return this.#h.response(records);
    } catch (error) {
      console.error("Error in getCropsDataByCropId controller:", error);
      return this.#h.response({ error });
    }
  }
  async deleteCropsByIds() {
    const { cropIds } = this.#request.payload;
    const userId = this.#request.userId;
    const transaction = null;

    try {
      // Loop through each cropId and call the service method to delete it
      await cropIds.reduce(async (previousCrop, cropId) => {
        await previousCrop;
        const result = await this.#cropService.deleteCrop(
          cropId,
          userId,
          this.#request,
          transaction,
        );

        if (result?.affectedRows === 0) {
          throw boom.notFound(`Crop with ID ${cropId} not found.`);
        }
      }, Promise.resolve());

      return this.#h.response({ message: "Crops deleted successfully." });
    } catch (error) {
      return this.#h.response({ error: error.message });
    }
  }
  async cropGroupNameExists() {
    const { cropIds } = this.#request.params;
    const { newGroupName } = this.#request.query;
    const { year } = this.#request.query;
    const { farmId } = this.#request.query;

    try {
      const cropIdsArray = cropIds.split(",").map((id) => Number.parseInt(id));
      const cropGroupNameAlreadyExist =
        await this.#cropService.cropGroupNameExists(
          cropIdsArray,
          newGroupName,
          year,
          farmId,
        );
      return this.#h.response(cropGroupNameAlreadyExist);
    } catch (error) {
      return this.#h.response({ error });
    }
  }
  async updateCropGroupName() {
    try {
      const { cropIds } = this.#request.params;
      const { cropGroupName } = this.#request.query;
      const { variety } = this.#request.query;
      const { year } = this.#request.query;
      const userId = this.#request.userId;
      const DECIMAL_RADIX = 10;
      const cropIdsArray = cropIds
        .split(",")
        .map((id) => Number.parseInt(id, DECIMAL_RADIX));
      const updateCropGroupName = await this.#cropService.updateCropGroupName(
        cropIdsArray,
        cropGroupName,
        variety,
        year,
        userId,
        this.#request,
      );
      return this.#h.response(updateCropGroupName); // Return the updated crop
    } catch (error) {
      console.error("Error in updateCropGroupName controller:", error);
      return this.#h.response({ error }); // Return error response
    }
  }

  async updateMultipleCrops() {
    try {
      const body = this.#request.payload;
      const userId = this.#request.userId;
      const transaction = null;

      const updatedResults = await this.#cropService.updateCropData(
        body,
        userId,
        this.#request,
        transaction,
      );

      return this.#h.response({
        updatedCrops: updatedResults,
      });
    } catch (error) {
      console.error("Error updating crops:", error);
      const statusCode = error?.statusCode || error?.response?.status || StatusCodeMapper.INTERNAL_SERVER_ERROR;
      return this.#h
        .response({
          message: StaticStrings.ERR_INTERNAL_SERVER_ERROR,
          error: error.message,
        })
        .code(statusCode);
    }
  }

  async copyPlanByHarvestYearAndFarmID() {
    try {
      const body = this.#request.payload;
      const userId = this.#request.userId;

      const results = await this.#cropService.copyPlan(
        body,
        userId,
        this.#request,
      );

      return this.#h.response(results);
    } catch (error) {
      console.error("Error copying crop:", error);
      return this.#h.response({
        message: StaticStrings.ERR_INTERNAL_SERVER_ERROR,
        error: error.message,
      });
    }
  }

  async mergeCrop() {
    try {
      const body = this.#request.payload;
      const userId = this.#request.userId;

      const results = await this.#cropService.mergeCrop(
        userId,
        body,
        this.#request,
      );

      return this.#h.response(results);
    } catch (error) {
      console.error("Error merging crop:", error);
      const statusCode = error?.statusCode || error?.response?.status || StatusCodeMapper.INTERNAL_SERVER_ERROR;
      return this.#h
        .response({
          message: StaticStrings.ERR_INTERNAL_SERVER_ERROR,
          error: error.message,
        })
        .code(statusCode);
    }
  }

  async getPlanByFieldIdAndYear() {
    const { fieldId } = this.#request.params;
    const { year } = this.#request.query;

    try {
      const cropData = await this.#cropService.getPlanByFieldIdAndYear(
        fieldId,
        year,
      );
      return this.#h.response(cropData);
    } catch (error) {
      return this.#h.response({ error });
    }
  }

  async getOrganicInorganicManuresByCropId() {
    const { cropId } = this.#request.params;
    try {
      const cropManureData =
        await this.#cropService.getOrganicInorganicManuresByCropId(cropId);
      return this.#h.response(cropManureData);
    } catch (error) {
      return this.#h.response({ error });
    }
  }
}

module.exports = { CropController };
