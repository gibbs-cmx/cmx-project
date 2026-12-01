import { Module } from "@nestjs/common";

import { AdminUsersController } from "./admin-users.controller";
import { UserController } from "./user.controller";
import { UserService } from "./user.service";

@Module({
  controllers: [UserController, AdminUsersController],
  providers: [UserService],
})
export class UserModule {}
